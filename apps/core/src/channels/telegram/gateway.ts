import type { EngineClientPort } from "viper-engine";
import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { TelegramCallback, TelegramDocument, TelegramPort, TelegramUpdate } from "./api.js";
import { hasOpenCards, type ChatState, type GatewayState, type StateStore } from "./state.js";
import { BOT_COMMANDS, HELP, refusalText } from "./format.js";
import { TelegramApprovals } from "./approvals.js";
import type { ActivityOptions } from "./activity.js";
import type { FollowOptions } from "./runs.js";
import { deliverRun } from "./delivery.js";
import { ASK_APPROVAL_MODE, statusMessage, stopRunId } from "./controls.js";
import { clearWaiting, TelegramQuestions } from "./questions.js";
import type { LiveTextChunk } from "./core-client.js";
import { pairChat } from "./pairing.js";
import { consumeUpdates, pollUpdates, reportUpdateFailure, telegramUpdateKey } from "./polling.js";
import { TelegramCardCleanup } from "./card-cleanup.js";
import { prepareTelegramRun } from "./start-run.js";

export type TelegramEngineClient = Pick<EngineClientPort, "createConversation" | "startRun" | "run" | "cancel" | "decideApproval" | "submitInput" | "conversation" | "events"> & {
  liveText?(runId: string, signal: AbortSignal): AsyncIterable<LiveTextChunk>;
  downloadArtifact?(path: string, signal: AbortSignal): Promise<TelegramDocument | undefined>;
};
type CallbackChat = NonNullable<TelegramCallback["message"]>["chat"];
interface Follower { readonly stop: AbortController; readonly task: Promise<void> }
export interface GatewayDeps {
  readonly api: TelegramPort;
  readonly client: TelegramEngineClient;
  readonly store: StateStore;
  /** Only these chat ids may use Viper. Required: an empty list refuses everyone (a per-user bot starts empty). */
  readonly allowedChats: ReadonlySet<number>;
  /** Strict access control: only numeric Telegram User IDs in this set are permitted. */
  readonly allowedUsers?: ReadonlySet<number>;
  /** Per-user bots: `/start <code>` from an unpaired private chat. Returns true when the chat is now paired. */
  readonly pair?: (chatId: number, code: string, username?: string) => Promise<boolean>;
  readonly pairUser?: (chatId: number, userId: number, username?: string) => Promise<boolean>;
  readonly maxAutoContinue: number;
  readonly readApprovalMode?: (signal?: AbortSignal) => Promise<ApprovalMode>;
  readonly writeApprovalMode?: (mode: ApprovalMode) => Promise<void>;
  readonly webUrl?: string;
  readonly activity?: ActivityOptions;
  readonly follow?: FollowOptions;
  readonly log?: (event: Record<string, unknown>) => void;
}

/** Durable runs are followed in the background so Telegram can still receive messages and commands. */
export class TelegramGateway {
  private state: GatewayState = { offset: 0, paused: false, chats: {} };
  private pendingSave = Promise.resolve();
  private readonly approvals: TelegramApprovals;
  private readonly questions: TelegramQuestions;
  private readonly cleanup: TelegramCardCleanup;
  private readonly followers = new Map<string, Follower>();
  private readonly cancelling = new Set<string>();
  private readonly lifetime = new AbortController();
  private readonly notified = new Set<string>();
  private work = new AbortController();

  constructor(private readonly deps: GatewayDeps) {
    this.cleanup = new TelegramCardCleanup(deps.api, () => this.persist());
    this.approvals = new TelegramApprovals(deps.api, deps.client, () => this.persist(), this.cleanup, deps.readApprovalMode, deps.writeApprovalMode);
    this.questions = new TelegramQuestions(deps.api, deps.client, () => this.persist(), this.cleanup, (chatId, runId) => this.resumeFollow(chatId, runId));
  }

  async init() {
    this.state = await this.deps.store.load();
    this.reconcile();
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

  async close() { this.lifetime.abort(); await this.idle(); await this.cleanup.idle(); }

  private reconcile(waitingOnly = false) {
    if (this.lifetime.signal.aborted) return;
    for (const id of this.deps.allowedChats) {
      const chat = this.state.chats[String(id)];
      if (!chat || this.isUserForbidden(id)) continue;
      void this.cleanup.flush(id, chat);
      if (waitingOnly && !hasOpenCards(chat)) continue;
      if (chat.activeRunId) this.follow(id, chat.activeRunId);
    }
  }

  async handle(update: TelegramUpdate) {
    if (this.lifetime.signal.aborted) return;
    if (update.callback_query) return this.onCallback(update.callback_query);
    if (update.message?.text) return this.onMessage(update.message, update.update_id);
  }

  private async onMessage(msg: NonNullable<TelegramUpdate["message"]>, updateId: number) {
    if (msg.chat.type !== undefined && msg.chat.type !== "private") return this.say(msg.chat.id, "Viper hanya melayani chat pribadi untuk saat ini.");
    const { id: chatId } = msg.chat, text = msg.text!.trim();
    if (!this.senderAllowed(chatId, msg.from?.id)) return this.refuse(chatId, msg.from?.id);
    if (!this.deps.allowedChats.has(chatId)) {
      if (!await pairChat(this.deps, msg, text, event => this.log(event))) return this.refuse(chatId, msg.from?.id);
      void this.syncCommands();
      return;
    }
    if (text.startsWith("/")) return this.command(chatId, text.split(/[\s@]/)[0]!.toLowerCase());
    return this.onUserText(chatId, text, updateId);
  }

  private senderAllowed(chatId: number, fromId?: number) {
    return !this.isUserForbidden(fromId) && (fromId === undefined || fromId === chatId);
  }
  private async onUserText(chatId: number, text: string, updateId: number) {
    if (this.state.paused) return this.say(chatId, "⏸ Viper sedang dijeda. Ketik /resume untuk mengaktifkan lagi.");
    if (!text) return;
    const chat = this.chat(chatId);
    if (chat.lastTextUpdateId === updateId) { this.reconcile(); return; }
    if (await this.questions.answerText(chatId, chat, text, updateId, this.inputSignal())) return;
    if (chat.activeRunId) return this.busy(chatId);
    await this.start(chatId, text, telegramUpdateKey(chatId, updateId), 0, updateId);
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
    if (name === "/id") return this.say(chatId, `Chat ID: ${chatId}`);
    return this.say(chatId, HELP);
  }

  private async status(chatId: number, chat: ChatState) {
    const mode = await this.deps.readApprovalMode?.(this.inputSignal()).catch(() => undefined);
    const status = statusMessage(chat, this.state.paused, this.deps.maxAutoContinue, mode, this.deps.webUrl, this.deps.writeApprovalMode !== undefined);
    await this.deps.api.send(chatId, status.text, status.buttons);
  }

  private async newChat(chatId: number, chat: ChatState) {
    if (chat.activeRunId) return this.busy(chatId);
    delete chat.conversationId;
    clearWaiting(chat);
    chat.autoContinues = 0;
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
    const runId = await prepareTelegramRun(this.deps.client, this.chat(chatId), text, key, autoContinues,
      () => this.persist(), AbortSignal.any([work, this.lifetime.signal]), updateId);
    if (!runId) return;
    if (work.aborted) { await this.cancelChat(chatId); return; }
    this.follow(chatId, runId, true);
  }

  private follow(chatId: number, runId: string, showActivity = false) {
    if (this.state.paused || this.lifetime.signal.aborted || this.followers.has(runId) || this.cancelling.has(runId)) return;
    const stop = new AbortController();
    const signal = AbortSignal.any([this.work.signal, this.lifetime.signal, stop.signal]);
    const task = deliverRun({ ...this.deps, chat: this.chat(chatId), chatId, runId, signal, showActivity, approvals: this.approvals, questions: this.questions,
      persist: () => this.persist(), notify: text => this.notifyOnce(chatId, runId, text),
      forgetNotice: () => this.notified.delete(runId), startNext: (text, key, count) => this.start(chatId, text, key, count) })
      .catch(error => this.followFailed(chatId, runId, signal, error))
      .finally(() => { this.followers.delete(runId); });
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
    const chat = query.message?.chat;
    if (!this.callbackAllowed(chat, query.from?.id)) return this.deps.api.answer(query.id, "Akses ditolak.");
    const stop = stopRunId(query.data);
    if (stop) return this.stopCurrent(query, chat.id, stop);
    if (query.data === ASK_APPROVAL_MODE) return this.approvals.resetMode(query.id);
    if (this.state.paused) return this.deps.api.answer(query.id, "Viper sedang dijeda. Ketik /resume dulu.");
    const signal = this.inputSignal();
    if (query.data?.startsWith("ask:")) return this.questions.respond(query, chat.id, this.chat(chat.id), signal);
    const result = await this.approvals.respond(query, chat.id, this.chat(chat.id), signal);
    if (result) this.resumeFollow(chat.id, result);
  }

  private inputSignal() { return AbortSignal.any([this.work.signal, this.lifetime.signal, AbortSignal.timeout(7_000)]); }
  private async stopCurrent(query: TelegramCallback, chatId: number, runId: string) {
    if (this.chat(chatId).activeRunId !== runId) return this.deps.api.answer(query.id, "Tugas ini sudah tidak aktif.");
    await this.deps.api.answer(query.id, "Mengirim permintaan penghentian…").catch(() => undefined);
    const stopped = await this.cancelChat(chatId, runId);
    if (stopped === "finished") return this.say(chatId, "Tugas ini sudah selesai. Hasilnya akan tetap dikirim.");
    await this.say(chatId, stopped ? "⏹ Permintaan penghentian tugas dikirim." : "Penghentian belum berhasil. Coba lagi.");
  }

  private callbackAllowed(chat: CallbackChat | undefined, actorId: number | undefined): chat is CallbackChat {
    return !!chat && (chat.type === undefined || chat.type === "private") && chat.id === actorId
      && this.deps.allowedChats.has(chat.id) && !this.isUserForbidden(actorId);
  }

  private refuse(chatId: number, fromId?: number) {
    const id = fromId ?? chatId;
    this.log({ event: "telegram_refused", chatId, fromId: id });
    return this.say(chatId, refusalText(id, (this.deps.allowedUsers?.size ?? 0) > 0, this.deps.pair !== undefined));
  }

  private async cancelAll() {
    const stopped = await Promise.all([...this.deps.allowedChats].map(chatId => this.cancelChat(chatId)));
    return stopped.filter(result => result === "cancelled");
  }

  private async cancelChat(chatId: number, expectedRunId?: string): Promise<"cancelled" | "finished" | undefined> {
    const chat = this.chat(chatId), runId = chat.activeRunId;
    if (!runId || (expectedRunId && runId !== expectedRunId) || this.cancelling.has(runId)) return undefined;
    this.cancelling.add(runId);
    this.followers.get(runId)?.stop.abort();
    try {
      const snapshot = await this.deps.client.cancel(runId, { signal: AbortSignal.timeout(10_000) });
      if (["completed", "partial", "failed"].includes(snapshot.status)) return "finished";
      await this.followers.get(runId)?.task;
      await this.clearRun(chatId, chat, runId);
      return "cancelled";
    } catch (error) {
      this.log({ event: "telegram_cancel_failed", runId, error: message(error) });
      return undefined;
    } finally {
      this.cancelling.delete(runId);
      if (chat.activeRunId === runId) this.resumeFollow(chatId, runId);
    }
  }

  private async clearRun(chatId: number, chat: ChatState, runId: string) {
    if (chat.activeRunId !== runId) return;
    delete chat.activeRunId;
    delete chat.deliveredParts;
    delete chat.deliveredDocuments;
    this.notified.delete(runId);
    await this.questions.close(chatId, chat, "⏹ Pekerjaan dibatalkan.");
    await this.approvals.closeCards(chatId, chat, "⏹ Pekerjaan dibatalkan.");
    await this.persist();
  }

  private chat(chatId: number): ChatState { return this.state.chats[String(chatId)] ??= {}; }
  private persist() {
    const saved = this.pendingSave.then(() => this.deps.store.save(this.state));
    this.pendingSave = saved.catch(() => undefined);
    return saved;
  }
  private async say(chatId: number, text: string) { await this.deps.api.send(chatId, text); }
  private log(event: Record<string, unknown>) { (this.deps.log ?? (value => console.log(JSON.stringify(value))))(event); }
}
function message(error: unknown) { return error instanceof Error ? error.message.slice(0, 300) : "unknown error"; }
