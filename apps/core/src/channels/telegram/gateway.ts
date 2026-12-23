import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { GatewayDeps } from "./deps.js";
import type { TelegramCallback, TelegramUpdate } from "./api.js";
import { hasOpenCards, type ChatState, type GatewayState, type QueuedMessage } from "./state.js";
import { BOT_COMMANDS, HELP, refusalText } from "./format.js";
import { TelegramApprovals } from "./approvals.js";
import { deliverRun, UndeliverableAnswer } from "./delivery.js";
import { MODE_COMMANDS } from "./controls.js";
import { changeApprovalMode, sendStatus } from "./mode.js";
import { clearWaiting, TelegramQuestions } from "./questions.js";
import { pairChat } from "./pairing.js";
import { consumeUpdates, pollUpdates, reportUpdateFailure, telegramUpdateKey } from "./polling.js";
import { TelegramCardCleanup } from "./card-cleanup.js";
import { prepareTelegramRun } from "./start-run.js";
import { TelegramGroups } from "./group-router.js";
import { isGroupType, textOf } from "./groups.js";
import { hasAttachment, promptWithAttachment } from "./inbound-media.js";
import { rememberRunDelivery, startAdopter, type AdopterHandle } from "./adopt.js";
import { conversationBusy, TelegramQueue } from "./queue.js";
import { TelegramModels } from "./models.js";
import { TelegramSchedules } from "./schedules.js";
import { answerLeakedAsk, isLeakedAskCallback } from "./leaked-ask.js";
import { routeTelegramCallback } from "./callback-gate.js";
import { cancelTelegramRun, stopTelegramRun } from "./cancel-run.js";
const MAX_FOLLOW_FAILURES = 10;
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
  private readonly starting = new Map<number, Promise<void>>();
  private readonly lifetime = new AbortController();
  private readonly notified = new Set<string>();
  /** Consecutive failed follow attempts per run; reconcile() retries on every poll, so without a cap a bug retries forever. */
  private readonly followFailures = new Map<string, number>();
  private work = new AbortController();
  private readonly groups: TelegramGroups;
  private readonly models: TelegramModels;
  private readonly schedules: TelegramSchedules;
  private readonly queue: TelegramQueue;
  private adopter: AdopterHandle | undefined;

  constructor(private readonly deps: GatewayDeps) {
    this.groups = new TelegramGroups({ deps, state: () => this.state, chat: id => this.chat(id), persist: () => this.persist(), say: (id, text) => this.say(id, text),
      forbidden: id => this.isUserForbidden(id), paused: () => this.state.paused, log: event => this.log(event), halt: id => this.haltGroup(id),
      userText: (id, text, updateId, label) => this.onUserText(id, text, updateId, label), attach: (msg, text) => this.withAttachment(msg, text), newChat: (id, chat) => this.newChat(id, chat),
      resume: async () => { await this.setPaused(false); this.reconcile(); }, mode: (id, mode, queryId) => this.setMode(id, mode, queryId, "group"),
      effort: id => this.models.showEffort(id), models: id => this.models.show(id) });
    this.queue = new TelegramQueue({ chat: id => this.chat(id), chatIds: () => this.groups.chatIds(), persist: () => this.persist(), say: (id, text) => this.say(id, text),
      ready: id => !this.state.paused && !this.lifetime.signal.aborted && !this.chat(id).activeRunId && !this.starting.has(id),
      start: (id, item) => this.start(id, item.text, item.key, 0, item.updateId), log: event => this.log(event) });
    this.cleanup = new TelegramCardCleanup(deps.api, () => this.persist());
    this.models = new TelegramModels(deps.api, deps.client.models, () => this.controlSignal());
    this.schedules = new TelegramSchedules(deps.api, deps.client.followups, () => this.controlSignal(), deps.now);
    // One account-wide mode for Web, DM and groups; in a group only the owner may switch it (see TelegramGroups).
    this.approvals = new TelegramApprovals(deps.api, deps.client, () => this.persist(), this.cleanup, deps.readApprovalMode, deps.writeApprovalMode);
    this.questions = new TelegramQuestions(deps.api, deps.client, () => this.persist(), this.cleanup, (chatId, runId) => this.resumeFollow(chatId, runId));
  }

  async init() {
    this.state = await this.deps.store.load();
    this.groups.followSchedules();
    this.reconcile();
    if (this.deps.adoptPollMs && this.deps.client.discoverRun) this.adopter = startAdopter({ client: this.deps.client, signal: this.lifetime.signal, chatIds: () => this.groups.chatIds(), scheduledOnly: id => this.groups.isGroup(id), paused: () => this.state.paused,
      eligible: id => (this.groups.isGroup(id) || !this.isUserForbidden(id)) && !this.starting.has(id), chat: id => this.state.chats[String(id)], followed: runId => this.followers.has(runId),
      persist: () => this.persist(), log: event => this.log(event), follow: (chatId, runId) => this.follow(chatId, runId) }, this.deps.adoptPollMs);
    return this;
  }

  async setPaused(paused: boolean) {
    this.state.paused = paused;
    if (paused) { this.work.abort(); this.queue.clearAll(); }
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

  async close() { this.adopter?.stop(); this.lifetime.abort(); await this.idle(); await this.cleanup.idle(); }

  private reconcile(waitingOnly = false) {
    if (this.lifetime.signal.aborted) return;
    for (const id of this.groups.chatIds()) {
      const chat = this.state.chats[String(id)];
      if (!chat || (!this.groups.isGroup(id) && this.isUserForbidden(id))) continue;
      void this.cleanup.flush(id, chat);
      if (!chat.activeRunId) void this.queue.drain(id);
      else if (!waitingOnly || hasOpenCards(chat)) this.follow(id, chat.activeRunId);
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
    if (chat.lastTextUpdateId === updateId || this.queue.has(chatId, updateId)) { this.reconcile(); return; }
    if (await this.questions.answerText(chatId, chat, text, updateId, this.inputSignal())) return;
    return this.startOrQueue(chatId, chat, { text: label ? `${label} ${text}` : text, key: telegramUpdateKey(chatId, updateId), updateId });
  }
  private async startOrQueue(chatId: number, chat: ChatState, item: QueuedMessage) {
    if (chat.activeRunId || this.starting.has(chatId) || chat.queue?.length) return this.queue.add(chatId, item);
    try { await this.start(chatId, item.text, item.key, 0, item.updateId); }
    catch (error) {
      if (!conversationBusy(error)) throw error;
      await this.queue.add(chatId, item); // a run this gateway does not know (scheduled seconds ago, or started in Web)
    }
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
    if (name === "/status") return sendStatus(chatId, chat, this.state.paused, this.modeDeps(), this.controlSignal());
    if (name === "/model") return this.models.show(chatId);
    if (name === "/mode" || name === "/effort") return this.models.showEffort(chatId);
    if (name === "/jadwal") return this.schedules.show(chatId);
    const mode = MODE_COMMANDS[name];
    if (mode) return this.setMode(chatId, mode);
    return this.say(chatId, commandHelp(chatId, name));
  }

  async setMode(chatId: number, mode: ApprovalMode | undefined, queryId?: string, scope: "dm" | "group" = "dm") {
    await changeApprovalMode(chatId, this.modeDeps(), mode, queryId, scope);
  }
  private modeDeps() {
    return { ...this.deps, log: (event: Record<string, unknown>) => this.log(event) };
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
    const queued = this.queue.clearAll();
    const runs = await this.setPaused(true);
    this.log({ event: "telegram_kill_switch", chatId, cancelled: runs.length });
    return this.say(chatId, `⏹ Dihentikan. ${runs.length} pekerjaan dibatalkan${queued ? `, ${queued} pesan antrean dibuang` : ""}, Viper dijeda. Ketik /resume untuk melanjutkan.`);
  }

  private start(chatId: number, text: string, key: string, autoContinues: number, updateId?: number): Promise<void> {
    const task = this.begin(chatId, text, key, autoContinues, updateId)
      .finally(() => { if (this.starting.get(chatId) === task) this.starting.delete(chatId); });
    this.starting.set(chatId, task);
    return task;
  }
  private async begin(chatId: number, text: string, key: string, autoContinues: number, updateId?: number) {
    const work = this.work.signal;
    delete this.chat(chatId).leakedAsk; // a typed answer or a new task retires its buttons
    const runId = await prepareTelegramRun(this.deps.client, this.chat(chatId), text, key, autoContinues,
      () => this.persist(), AbortSignal.any([work, this.lifetime.signal]), updateId);
    if (runId && work.aborted) await this.cancelChat(chatId);
    else if (runId) this.follow(chatId, runId, true);
  }

  /** Group /stop: nothing queued may start after it, a start in flight is waited for, and a scheduled run is looked up first. */
  private async haltGroup(chatId: number) {
    const queued = this.queue.clear(chatId);
    await this.starting.get(chatId)?.catch(() => undefined);
    if (!this.chat(chatId).activeRunId) await this.adopter?.check(chatId);
    return { run: await this.cancelChat(chatId), queued };
  }

  private follow(chatId: number, runId: string, showActivity = false) {
    if (this.state.paused || this.lifetime.signal.aborted || this.followers.has(runId) || this.cancelling.has(runId)) return;
    const stop = new AbortController();
    const signal = AbortSignal.any([this.work.signal, this.lifetime.signal, stop.signal]);
    const task = deliverRun({ ...this.deps, chat: this.chat(chatId), chatId, runId, signal, showActivity, approvals: this.approvals, questions: this.questions,
      persist: () => this.persist(), notify: text => this.notifyOnce(chatId, runId, text),
      forgetNotice: () => this.notified.delete(runId), startNext: (text, key, count) => this.start(chatId, text, key, count),
      markDelivered: () => this.markDelivered(chatId, runId) })
      .then(() => { this.followFailures.delete(runId); })
      .catch(error => this.followFailed(chatId, runId, signal, error))
      .finally(() => { this.followers.delete(runId); this.groups.reopen(chatId); return this.queue.drain(chatId); });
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
    // A permanent rejection has already cleared the chat and will not be retried; say so instead of "trying again".
    if (error instanceof UndeliverableAnswer) {
      await this.notifyOnce(chatId, runId, `⚠️ Hasil run tidak bisa dikirim ke Telegram: ${error.message}\nBuka Web UI untuk melihat jawabannya.`);
      return;
    }
    const failures = (this.followFailures.get(runId) ?? 0) + 1;
    this.followFailures.set(runId, failures);
    if (failures >= MAX_FOLLOW_FAILURES) {
      // Give up: keeping activeRunId would answer every new message with "Viper sedang bekerja" forever.
      this.log({ event: "telegram_follow_given_up", runId, failures });
      this.followFailures.delete(runId);
      await this.clearRun(chatId, this.chat(chatId), runId).catch(() => undefined);
      await this.say(chatId, `⚠️ Hasil run tidak bisa diambil setelah ${failures} percobaan. Chat dibebaskan; buka Web UI untuk melihat jawabannya.`).catch(() => undefined);
      return;
    }
    await this.notifyOnce(chatId, runId, "⚠️ Gagal mengambil hasil dari Viper. Telegram akan mencoba lagi.");
  }

  private async notifyOnce(chatId: number, runId: string, text: string) {
    if (this.notified.has(runId)) return;
    this.notified.add(runId);
    await this.say(chatId, text).catch(() => { this.notified.delete(runId); });
  }

  private onCallback(query: TelegramCallback) {
    return routeTelegramCallback({ api: this.deps.api, groups: this.groups, allowedChats: this.deps.allowedChats,
      forbidden: id => this.isUserForbidden(id) }, query, {
      stop: (id, runId) => stopTelegramRun(this.deps.api, query.id, id, runId, this.chat(id).activeRunId, () => this.cancelChat(id, runId)),
      mode: (id, mode, scope) => this.setMode(id, mode, query.id, scope),
      model: id => this.models.choose(query, id), schedule: id => this.schedules.choose(query, id),
      paused: () => this.state.paused, answer: id => this.onAnswer(query, id),
    });
  }
  private async onAnswer(query: TelegramCallback, chatId: number) {
    const signal = this.inputSignal();
    const chat = this.chat(chatId);
    if (isLeakedAskCallback(query.data)) {
      const label = await answerLeakedAsk(this.deps.api, query, chat, Boolean(chat.activeRunId) || this.starting.has(chatId), () => this.persist());
      if (label) await this.start(chatId, label, `tg-${chatId}-lq-${query.id}`, 0);
      return;
    }
    if (query.data?.startsWith("ask:")) return this.questions.respond(query, chatId, chat, signal);
    const result = await this.approvals.respond(query, chatId, chat, signal);
    if (result) this.resumeFollow(chatId, result);
  }
  private controlSignal() { return AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(7_000)]); }
  private inputSignal() { return AbortSignal.any([this.work.signal, this.controlSignal()]); }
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

  private cancelRun(chatId: number, chat: ChatState, runId: string) {
    return cancelTelegramRun(this.deps.client, runId, async () => {
      await this.followers.get(runId)?.task;
      await this.clearRun(chatId, chat, runId);
    }, error => this.log({ event: "telegram_cancel_failed", runId, error: message(error) }))
      .then(async result => {
        // The run is over but its delivery already failed: "the result will still be sent" is false, so /stop frees the chat.
        if (result === "finished" && this.followFailures.has(runId)) {
          this.followFailures.delete(runId);
          await this.clearRun(chatId, chat, runId);
        }
        return result;
      });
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
    if (this.deps.adoptPollMs && this.deps.client.discoverRun && (this.deps.allowedChats.has(chatId) || this.groups.isGroup(chatId))) rememberRunDelivery(this.chat(chatId), runId);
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
function commandHelp(chatId: number, name: string) { return name === "/id" ? `Chat ID: ${chatId}` : HELP; }
