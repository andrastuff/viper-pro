import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { GatewayDeps } from "./deps.js";
import type { TelegramCallback, TelegramUpdate } from "./api.js";
import { hasOpenCards, type ChatState, type GatewayState } from "./state.js";
import { BOT_COMMANDS, HELP, refusalText } from "./format.js";
import { TelegramApprovals } from "./approvals.js";
import { deliverRun } from "./delivery.js";
import { approvalModeCallback, MODE_COMMANDS, stopRunId } from "./controls.js";
import { changeApprovalMode, sendStatus } from "./mode.js";
import { clearWaiting, TelegramQuestions } from "./questions.js";
import { pairChat } from "./pairing.js";
import { consumeUpdates, pollUpdates, reportUpdateFailure, telegramUpdateKey } from "./polling.js";
import { TelegramCardCleanup } from "./card-cleanup.js";
import { prepareTelegramRun } from "./start-run.js";
import { TelegramGroups } from "./group-router.js";
import { isGroupType, textOf } from "./groups.js";
import { hasAttachment, promptWithAttachment } from "./inbound-media.js";
import { rememberRunDelivery, startAdopter } from "./adopt.js";
import { isModelCallback, TelegramModels } from "./models.js";
import { isScheduleCallback, TelegramSchedules } from "./schedules.js";
import { LEAKED_ASK_CALLBACK } from "./leaked-ask.js";
import { callbackGate } from "./callback-gate.js";
interface Follower { readonly stop: AbortController; readonly task: Promise<void> }
export type { GatewayDeps, TelegramEngineClient } from "./deps.js";

export class TelegramGateway {
  private state: GatewayState = { offset: 0, paused: false, chats: {} };
  private pendingSave = Promise.resolve();
  private readonly approvals: TelegramApprovals;
  private readonly questions: TelegramQuestions;
  private readonly cleanup: TelegramCardCleanup;
  private readonly followers = new Map<string, Follower>();
  private readonly cancelling = new Set<string>();
  private readonly starting = new Set<number>();
  private readonly lifetime = new AbortController();
  private readonly notified = new Set<string>();
  private work = new AbortController();
  private readonly groups: TelegramGroups;
  private readonly models: TelegramModels;
  private readonly schedules: TelegramSchedules;
  private stopAdopting: (() => void) | undefined;

  constructor(private readonly deps: GatewayDeps) {
    this.groups = new TelegramGroups({ deps, state: () => this.state, chat: id => this.chat(id), persist: () => this.persist(), say: (id, text) => this.say(id, text),
      forbidden: id => this.isUserForbidden(id), paused: () => this.state.paused, log: event => this.log(event), cancel: id => this.cancelChat(id),
      userText: (id, text, updateId, label) => this.onUserText(id, text, updateId, label), attach: (msg, text) => this.withAttachment(msg, text), newChat: (id, chat) => this.newChat(id, chat),
      resume: async () => { await this.setPaused(false); this.reconcile(); }, mode: (id, mode, queryId) => this.setMode(id, mode, queryId, "group"),
      effort: id => this.models.showEffort(id), models: id => this.models.show(id) });
    this.cleanup = new TelegramCardCleanup(deps.api, () => this.persist());
    this.models = new TelegramModels(deps.api, deps.client.models, () => this.controlSignal());
    this.schedules = new TelegramSchedules(deps.api, deps.client.followups, () => this.controlSignal(), deps.now);
    // One account-wide mode for Web, DM and groups; in a group only the owner may switch it (see TelegramGroups).
    this.approvals = new TelegramApprovals(deps.api, deps.client, () => this.persist(), this.cleanup, deps.readApprovalMode, deps.writeApprovalMode);
    this.questions = new TelegramQuestions(deps.api, deps.client, () => this.persist(), this.cleanup, (chatId, runId) => this.resumeFollow(chatId, runId));
  }

  async init() {
    this.state = await this.deps.store.load();
    this.reconcile();
    if (this.deps.adoptPollMs && this.deps.client.discoverRun) this.stopAdopting = startAdopter({ client: this.deps.client, signal: this.lifetime.signal, allowed: this.deps.allowedChats, paused: () => this.state.paused,
      eligible: id => !this.groups.isGroup(id) && !this.isUserForbidden(id) && !this.starting.has(id), chat: id => this.state.chats[String(id)], followed: runId => this.followers.has(runId),
      persist: () => this.persist(), log: event => this.log(event), follow: (chatId, runId) => this.follow(chatId, runId) }, this.deps.adoptPollMs);
    return this;
  }

  async setPaused(paused: boolean) {
    this.state.paused = paused;
    if (paused) this.work.abort();
    else if (this.work.signal.aborted) this.work = new AbortController();
    await this.persist();
    return paused ? this.cancelAll() : [];
  }
  get paused() { return this.state.paused; }
  async poll(timeoutSec = 25, signal = this.lifetime.signal) {
    const updates = await pollUpdates(this.deps.api, this.state.offset, timeoutSec, signal, () => this.reconcile(true));
    await consumeUpdates(this.state, updates, signal, update => this.handle(update), () => this.persist(), (update, error) => {
      this.log({ event: "telegram_update_failed", error: message(error) });
      return reportUpdateFailure(this.deps.api, update, error);
    });
    this.reconcile();
  }

  async idle() { while (this.followers.size) await Promise.allSettled([...this.followers.values()].map(follower => follower.task)); }

  async close() { this.stopAdopting?.(); this.lifetime.abort(); await this.idle(); await this.cleanup.idle(); }

  private reconcile(waitingOnly = false) {
    if (this.lifetime.signal.aborted) return;
    for (const id of this.groups.chatIds()) {
      const chat = this.state.chats[String(id)];
      if (!chat || (!this.groups.isGroup(id) && this.isUserForbidden(id))) continue;
      void this.cleanup.flush(id, chat);
      if (waitingOnly && !hasOpenCards(chat)) continue;
      if (chat.activeRunId) this.follow(id, chat.activeRunId);
    }
  }

  async handle(update: TelegramUpdate) {
    if (this.lifetime.signal.aborted) return;
    if (update.callback_query) return this.onCallback(update.callback_query);
    const msg = update.message;
    if (!msg || !(textOf(msg) || hasAttachment(msg))) return;
    return isGroupType(msg.chat.type) ? this.groups.message(msg, update.update_id) : this.onMessage(msg, update.update_id);
  }

  private async onMessage(msg: NonNullable<TelegramUpdate["message"]>, updateId: number) {
    if (msg.chat.type !== undefined && msg.chat.type !== "private") return; // channels: ignored silently; groups are routed in handle()
    const { id: chatId } = msg.chat, text = textOf(msg);
    if (!this.senderAllowed(chatId, msg.from?.id)) return this.refuse(chatId, msg.from?.id);
    if (!this.deps.allowedChats.has(chatId)) return this.tryPair(msg, text);
    if (text.startsWith("/")) return this.command(chatId, text.split(/[\s@]/)[0]!.toLowerCase());
    return this.onUserText(chatId, await this.withAttachment(msg, text), updateId);
  }
  private async tryPair(msg: NonNullable<TelegramUpdate["message"]>, text: string) {
    if (!await pairChat(this.deps, msg, text, event => this.log(event))) return this.refuse(msg.chat.id, msg.from?.id);
    void this.syncCommands();
  }
  private withAttachment(msg: NonNullable<TelegramUpdate["message"]>, text: string) {
    return promptWithAttachment(this.deps.api, this.deps.inboundDir, msg, text, this.inputSignal(), report => this.say(msg.chat.id, report));
  }
  private senderAllowed(chatId: number, fromId?: number) {
    return !this.isUserForbidden(fromId) && (fromId === undefined || fromId === chatId);
  }
  private async onUserText(chatId: number, text: string, updateId: number, label?: string) {
    if (this.state.paused) return this.say(chatId, "⏸ Viper sedang dijeda. Ketik /resume untuk mengaktifkan lagi.");
    if (!text) return;
    const chat = this.chat(chatId);
    if (chat.lastTextUpdateId === updateId) { this.reconcile(); return; }
    if (await this.questions.answerText(chatId, chat, text, updateId, this.inputSignal())) return;
    if (chat.activeRunId || this.starting.has(chatId)) return this.busy(chatId);
    await this.start(chatId, label ? `${label} ${text}` : text, telegramUpdateKey(chatId, updateId), 0, updateId);
  }

  private isUserForbidden(fromId?: number): boolean {
    const users = this.deps.allowedUsers;
    return Boolean(users && users.size > 0 && (!fromId || !users.has(fromId)));
  }
  async syncCommands() {
    try { await this.deps.api.setCommands?.(BOT_COMMANDS); }
    catch (error) { this.log({ event: "telegram_set_commands_failed", error: message(error) }); }
  }

  private async command(chatId: number, name: string) {
    const chat = this.chat(chatId);
    if (name === "/new") return this.newChat(chatId, chat);
    if (name === "/stop") return this.stop(chatId);
    if (name === "/resume") { await this.setPaused(false); this.reconcile(); return this.say(chatId, "▶️ Viper aktif lagi."); }
    if (name === "/status") return this.status(chatId, chat);
    if (name === "/model") return this.models.show(chatId);
    if (name === "/mode" || name === "/effort") return this.models.showEffort(chatId);
    if (name === "/jadwal") return this.schedules.show(chatId);
    const mode = MODE_COMMANDS[name];
    if (mode) return this.setMode(chatId, mode);
    return this.say(chatId, name === "/id" ? `Chat ID: ${chatId}` : HELP);
  }

  async setMode(chatId: number, mode: ApprovalMode | undefined, queryId?: string, scope: "dm" | "group" = "dm") {
    await changeApprovalMode(chatId, this.modeDeps(), mode, queryId, scope);
  }
  private modeDeps() {
    return { ...this.deps, log: (event: Record<string, unknown>) => this.log(event) };
  }
  private async status(chatId: number, chat: ChatState) {
    await sendStatus(chatId, chat, this.state.paused, this.modeDeps(), this.controlSignal());
  }
  private async newChat(chatId: number, chat: ChatState) {
    if (chat.activeRunId || this.starting.has(chatId)) return this.busy(chatId);
    delete chat.conversationId; clearWaiting(chat); chat.autoContinues = 0;
    delete chat.runCursor; delete chat.adoptedRunId; delete chat.deliveredRunIds; delete chat.pendingStart;
    await this.persist();
    return this.say(chatId, "🆕 Percakapan baru dimulai.");
  }

  private busy(chatId: number) {
    const hasApproval = Object.keys(this.chat(chatId).approvalCards ?? {}).length > 0;
    return this.say(chatId, hasApproval ? "🔐 Viper menunggu persetujuan. Gunakan tombol pada kartu persetujuan atau ketik /stop."
      : "⏳ Viper sedang bekerja. Tunggu hasilnya, atau ketik /stop untuk membatalkan.");
  }

  private async stop(chatId: number) {
    const runs = await this.setPaused(true);
    this.log({ event: "telegram_kill_switch", chatId, cancelled: runs.length });
    return this.say(chatId, `⏹ Dihentikan. ${runs.length} pekerjaan dibatalkan, Viper dijeda. Ketik /resume untuk melanjutkan.`);
  }

  private async start(chatId: number, text: string, key: string, autoContinues: number, updateId?: number) {
    const work = this.work.signal;
    delete this.chat(chatId).leakedAsk; // a typed answer or a new task retires its buttons
    this.starting.add(chatId);
    try {
      const runId = await prepareTelegramRun(this.deps.client, this.chat(chatId), text, key, autoContinues,
        () => this.persist(), AbortSignal.any([work, this.lifetime.signal]), updateId);
      if (runId && work.aborted) await this.cancelChat(chatId);
      else if (runId) this.follow(chatId, runId, true);
    } finally { this.starting.delete(chatId); }
  }

  private follow(chatId: number, runId: string, showActivity = false) {
    if (this.state.paused || this.lifetime.signal.aborted || this.followers.has(runId) || this.cancelling.has(runId)) return;
    const stop = new AbortController();
    const signal = AbortSignal.any([this.work.signal, this.lifetime.signal, stop.signal]);
    const task = deliverRun({ ...this.deps, chat: this.chat(chatId), chatId, runId, signal, showActivity, approvals: this.approvals, questions: this.questions,
      persist: () => this.persist(), notify: text => this.notifyOnce(chatId, runId, text),
      forgetNotice: () => this.notified.delete(runId), startNext: (text, key, count) => this.start(chatId, text, key, count),
      markDelivered: () => this.markDelivered(chatId, runId) })
      .catch(error => this.followFailed(chatId, runId, signal, error))
      .finally(() => { this.followers.delete(runId); this.groups.reopen(chatId); });
    this.followers.set(runId, { stop, task });
  }

  private resumeFollow(chatId: number, runId: string) {
    const prior = this.followers.get(runId);
    if (!prior) return this.follow(chatId, runId);
    void prior.task.then(() => { if (this.chat(chatId).activeRunId === runId) this.follow(chatId, runId); });
  }

  private async followFailed(chatId: number, runId: string, signal: AbortSignal, error: unknown) {
    if (signal.aborted) return;
    this.log({ event: "telegram_follow_failed", runId, error: message(error) });
    await this.notifyOnce(chatId, runId, "⚠️ Gagal mengambil hasil dari Viper. Telegram akan mencoba lagi.");
  }

  private async notifyOnce(chatId: number, runId: string, text: string) {
    if (this.notified.has(runId)) return;
    this.notified.add(runId);
    await this.say(chatId, text).catch(() => { this.notified.delete(runId); });
  }

  private async onCallback(query: TelegramCallback) {
    const chat = await callbackGate({ api: this.deps.api, groups: this.groups, allowedChats: this.deps.allowedChats,
      forbidden: id => this.isUserForbidden(id) }, query);
    if (!chat) return;
    const stop = stopRunId(query.data);
    if (stop) return this.stopCurrent(query, chat.id, stop);
    const approvalMode = approvalModeCallback(query.data);
    if (approvalMode) return this.setMode(chat.id, approvalMode, query.id, isGroupType(chat.type) ? "group" : "dm");
    if (isModelCallback(query.data)) return this.models.choose(query, chat.id);
    if (isScheduleCallback(query.data)) return this.schedules.choose(query, chat.id);
    if (this.state.paused) return this.deps.api.answer(query.id, "Viper sedang dijeda. Ketik /resume dulu.");
    const signal = this.inputSignal();
    if (LEAKED_ASK_CALLBACK.test(query.data ?? "")) return this.leakedAnswer(query, chat.id);
    if (query.data?.startsWith("ask:")) return this.questions.respond(query, chat.id, this.chat(chat.id), signal);
    const result = await this.approvals.respond(query, chat.id, this.chat(chat.id), signal);
    if (result) this.resumeFollow(chat.id, result);
  }
  private controlSignal() { return AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(7_000)]); }
  /** A tap on a question that had leaked as JSON: the option becomes the next message, as if typed. */
  private async leakedAnswer(query: TelegramCallback, chatId: number) {
    const chat = this.chat(chatId), card = chat.leakedAsk;
    const label = card && card.messageId === query.message?.message_id ? card.options[Number(LEAKED_ASK_CALLBACK.exec(query.data ?? "")![1])] : undefined;
    if (!card || !label) return this.deps.api.answer(query.id, "Pertanyaan ini sudah dijawab atau kedaluwarsa.");
    if (chat.activeRunId || this.starting.has(chatId)) return this.deps.api.answer(query.id, "Viper masih bekerja. Coba lagi setelah selesai.");
    delete chat.leakedAsk;
    await this.persist();
    await this.deps.api.answer(query.id, label.slice(0, 190)).catch(() => undefined);
    await this.deps.api.edit(chatId, card.messageId, `${query.message?.text ?? "❓"}\n\n✔️ Dipilih: ${label}`, []).catch(() => undefined);
    await this.start(chatId, label, `tg-${chatId}-lq-${query.id}`, 0);
  }
  private inputSignal() { return AbortSignal.any([this.work.signal, this.controlSignal()]); }
  private async stopCurrent(query: TelegramCallback, chatId: number, runId: string) {
    if (this.chat(chatId).activeRunId !== runId) return this.deps.api.answer(query.id, "Tugas ini sudah tidak aktif.");
    await this.deps.api.answer(query.id, "Mengirim permintaan penghentian…").catch(() => undefined);
    const stopped = await this.cancelChat(chatId, runId);
    if (stopped === "finished") return this.say(chatId, "Tugas ini sudah selesai. Hasilnya akan tetap dikirim.");
    await this.say(chatId, stopped ? "⏹ Permintaan penghentian tugas dikirim." : "Penghentian belum berhasil. Coba lagi.");
  }

  private refuse(chatId: number, fromId?: number) {
    const id = fromId ?? chatId;
    this.log({ event: "telegram_refused", chatId, fromId: id });
    return this.say(chatId, refusalText(id, (this.deps.allowedUsers?.size ?? 0) > 0, this.deps.pair !== undefined));
  }
  private async cancelAll() {
    const stopped = await Promise.all(this.groups.chatIds().map(chatId => this.cancelChat(chatId)));
    return stopped.filter(result => result === "cancelled");
  }
  private async cancelChat(chatId: number, expectedRunId?: string): Promise<"cancelled" | "finished" | undefined> {
    const chat = this.chat(chatId), runId = chat.activeRunId;
    if (!runId || (expectedRunId && runId !== expectedRunId) || this.cancelling.has(runId)) return undefined;
    this.cancelling.add(runId);
    this.followers.get(runId)?.stop.abort();
    try { return await this.cancelRun(chatId, chat, runId); }
    finally { this.cancelling.delete(runId); if (chat.activeRunId === runId) this.resumeFollow(chatId, runId); }
  }

  private async cancelRun(chatId: number, chat: ChatState, runId: string): Promise<"cancelled" | "finished" | undefined> {
    try {
      const snapshot = await this.deps.client.cancel(runId, { signal: AbortSignal.timeout(10_000) });
      if (["completed", "partial", "failed"].includes(snapshot.status)) return "finished";
      await this.followers.get(runId)?.task;
      await this.clearRun(chatId, chat, runId);
      return "cancelled";
    } catch (error) {
      this.log({ event: "telegram_cancel_failed", runId, error: message(error) });
      return undefined;
    }
  }

  private async clearRun(chatId: number, chat: ChatState, runId: string) {
    if (chat.activeRunId !== runId) return;
    this.markDelivered(chatId, runId); delete chat.activeRunId;
    delete chat.deliveredParts; delete chat.deliveredNoteSequence; delete chat.deliveredDocuments; this.notified.delete(runId);
    await this.questions.close(chatId, chat, "⏹ Pekerjaan dibatalkan.");
    await this.approvals.closeCards(chatId, chat, "⏹ Pekerjaan dibatalkan.");
    await this.persist();
  }

  private chat(chatId: number): ChatState { return this.state.chats[String(chatId)] ??= {}; }
  private markDelivered(chatId: number, runId: string) {
    if (this.deps.adoptPollMs && this.deps.client.discoverRun && this.deps.allowedChats.has(chatId)) rememberRunDelivery(this.chat(chatId), runId);
  }
  private persist() {
    const saved = this.pendingSave.then(() => this.deps.store.save(this.state));
    this.pendingSave = saved.catch(() => undefined);
    return saved;
  }
  private async say(chatId: number, text: string) { await this.deps.api.send(chatId, text); }
  private log(event: Record<string, unknown>) { (this.deps.log ?? (value => console.log(JSON.stringify(value))))(event); }
}
function message(error: unknown) { return error instanceof Error ? error.message.slice(0, 300) : "unknown error"; }
