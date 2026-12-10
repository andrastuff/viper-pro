import type { EngineClientPort } from "viper-engine";
import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { TelegramCallback, TelegramPort, TelegramUpdate } from "./api.js";
import type { ChatState, GatewayState, StateStore } from "./state.js";
import { BOT_COMMANDS, HELP, refusalText } from "./format.js";
import { TelegramApprovals } from "./approvals.js";
import type { ActivityOptions } from "./activity.js";
import type { FollowOptions } from "./runs.js";
import { deliverRun } from "./delivery.js";
import { pendingAskRequest, replyContent } from "../ask-reply.js";

export type TelegramEngineClient = Pick<EngineClientPort, "createConversation" | "startRun" | "run" | "cancel" | "decideApproval" | "submitInput" | "conversation" | "events">;
type CallbackChat = NonNullable<TelegramCallback["message"]>["chat"];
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
  /** Auto-pairing when user ID is in allowedUsers */
  readonly pairUser?: (chatId: number, userId: number, username?: string) => Promise<boolean>;
  readonly maxAutoContinue: number;
  readonly readApprovalMode?: (signal?: AbortSignal) => Promise<ApprovalMode>;
  readonly activity?: ActivityOptions;
  readonly follow?: FollowOptions;
  readonly log?: (event: Record<string, unknown>) => void;
}

/** Durable runs are followed in the background so Telegram can still receive messages and commands. */
export class TelegramGateway {
  private state: GatewayState = { offset: 0, paused: false, chats: {} };
  private pendingSave = Promise.resolve();
  private readonly approvals: TelegramApprovals;
  private readonly followers = new Map<string, Promise<void>>();
  private readonly lifetime = new AbortController();
  private readonly notified = new Set<string>();
  private work = new AbortController();

  constructor(private readonly deps: GatewayDeps) {
    this.approvals = new TelegramApprovals(deps.api, deps.client, () => this.persist(), deps.readApprovalMode);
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

  // Persist the offset first to prevent replay after a crash.
  async poll(timeoutSec = 25, signal = this.lifetime.signal) {
    const updates = await this.deps.api.updates(this.state.offset, timeoutSec, signal);
    for (const update of updates) {
      if (signal.aborted) return;
      if (update.update_id < this.state.offset) continue;
      this.state.offset = update.update_id + 1;
      await this.persist();
      await this.handle(update).catch(error => this.log({ event: "telegram_update_failed", error: message(error) }));
    }
    this.reconcile();
  }

  async idle() { while (this.followers.size) await Promise.allSettled([...this.followers.values()]); }

  async close() { this.lifetime.abort(); await this.idle(); }

  private reconcile() {
    for (const id of this.deps.allowedChats) {
      const runId = this.state.chats[String(id)]?.activeRunId;
      if (runId && !this.isUserForbidden(id)) this.follow(id, runId);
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
    if (!this.deps.allowedChats.has(chatId)) return this.unpaired(chatId, text, msg.from?.username, msg.from?.id);
    if (text.startsWith("/")) return this.command(chatId, text.split(/[\s@]/)[0]!.toLowerCase());
    return this.onUserText(chatId, text, updateId);
  }

  private senderAllowed(chatId: number, fromId?: number) {
    return !this.isUserForbidden(fromId) && (fromId === undefined || fromId === chatId);
  }

  private async onUserText(chatId: number, text: string, updateId: number) {
    if (this.state.paused) return this.say(chatId, "⏸ Viper sedang dijeda. Ketik /resume untuk mengaktifkan lagi.");
    if (!text) return;
    const key = `tg-${chatId}-${updateId}`;
    if (await this.answer(chatId, text, key)) return;
    if (this.chat(chatId).activeRunId) return this.busy(chatId);
    await this.start(chatId, text, key, 0);
  }

  // Plain text answers an open clarification in the existing run.
  private async answer(chatId: number, text: string, key: string): Promise<boolean> {
    const chat = this.chat(chatId), runId = chat.waitingRunId;
    if (!runId) return false;
    try {
      const snapshot = await this.deps.client.run(runId);
      if (snapshot.status !== "waiting_for_input") {
        delete chat.waitingRunId;
        await this.persist();
        return false;
      }
      const request = await pendingAskRequest(this.deps.client, snapshot.conversationId).catch(() => undefined);
      await this.deps.client.submitInput(runId, { inputId: key, expectedRevision: snapshot.revision, input: { content: replyContent(request, text) } });
    } catch (error) {
      this.log({ event: "telegram_input_failed", chatId, runId, error: message(error) });
      await this.say(chatId, "⚠️ Jawaban gagal dikirim. Coba kirim lagi, atau jawab di UI.");
      return true;
    }
    delete chat.waitingRunId;
    chat.activeRunId = runId;
    await this.persist();
    this.resumeFollow(chatId, runId);
    return true;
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
    if (name === "/status") return this.say(chatId, this.status(chat));
    if (name === "/id") return this.say(chatId, `Chat ID: ${chatId}`);
    return this.say(chatId, HELP);
  }

  private status(chat: ChatState) {
    return [`Status: ${this.state.paused ? "⏸ dijeda" : "▶️ aktif"}`, `Pekerjaan berjalan: ${chat.activeRunId ? "ya" : "tidak"}`,
      `Lanjut otomatis: maks ${this.deps.maxAutoContinue}x per permintaan`, `Persetujuan menunggu: ${Object.keys(chat.approvalCards ?? {}).length}`].join("\n");
  }

  private async newChat(chatId: number, chat: ChatState) {
    if (chat.activeRunId) return this.busy(chatId);
    delete chat.conversationId;
    delete chat.waitingRunId;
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

  private async start(chatId: number, text: string, key: string, autoContinues: number) {
    const chat = this.chat(chatId);
    const work = this.work.signal;
    if (!chat.conversationId) chat.conversationId = (await this.deps.client.createConversation({ title: "Telegram" })).conversationId;
    if (work.aborted || this.lifetime.signal.aborted) return;
    const run = await this.deps.client.startRun(chat.conversationId, { input: { content: [{ type: "text", text }] } }, key);
    chat.activeRunId = run.runId;
    chat.autoContinues = autoContinues;
    delete chat.deliveredParts;
    await this.persist();
    if (work.aborted) { await this.cancelChat(chatId); return; }
    this.follow(chatId, run.runId, true);
  }

  private follow(chatId: number, runId: string, showActivity = false) {
    if (this.state.paused || this.lifetime.signal.aborted || this.followers.has(runId)) return;
    const signal = AbortSignal.any([this.work.signal, this.lifetime.signal]);
    const task = deliverRun({ ...this.deps, chat: this.chat(chatId), chatId, runId, signal, showActivity, approvals: this.approvals,
      persist: () => this.persist(), notify: text => this.notifyOnce(chatId, runId, text),
      forgetNotice: () => this.notified.delete(runId), startNext: (text, key, count) => this.start(chatId, text, key, count) })
      .catch(error => this.followFailed(chatId, runId, signal, error))
      .finally(() => { this.followers.delete(runId); });
    this.followers.set(runId, task);
  }

  private resumeFollow(chatId: number, runId: string) {
    const prior = this.followers.get(runId);
    if (!prior) return this.follow(chatId, runId);
    void prior.then(() => { if (this.chat(chatId).activeRunId === runId) this.follow(chatId, runId); });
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
    if (this.state.paused) return this.deps.api.answer(query.id, "Viper sedang dijeda. Ketik /resume dulu.");
    const signal = AbortSignal.any([this.work.signal, this.lifetime.signal, AbortSignal.timeout(5_000)]);
    const result = await this.approvals.respond(query, chat.id, this.chat(chat.id), signal);
    if (result) this.resumeFollow(chat.id, result);
  }

  private callbackAllowed(chat: CallbackChat | undefined, actorId: number | undefined): chat is CallbackChat {
    return !!chat && (chat.type === undefined || chat.type === "private") && chat.id === actorId
      && this.deps.allowedChats.has(chat.id) && !this.isUserForbidden(actorId);
  }

  private async unpaired(chatId: number, text: string, username?: string, fromId?: number) {
    if (fromId && this.deps.allowedUsers?.has(fromId) && await this.deps.pairUser?.(chatId, fromId, username)) {
      this.log({ event: "telegram_user_paired", chatId, fromId });
      void this.syncCommands();
      return this.say(chatId, `✅ Terhubung dengan Viper!\nHalo! User ID ${fromId} terverifikasi.\n\n${HELP}`);
    }
    const code = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{6,64})$/.exec(text)?.[1];
    if (code && this.deps.pair && await this.deps.pair(chatId, code, username)) {
      this.log({ event: "telegram_paired", chatId });
      void this.syncCommands();
      return this.say(chatId, `✅ Terhubung dengan Viper.\n\n${HELP}`);
    }
    return this.refuse(chatId, fromId);
  }

  private refuse(chatId: number, fromId?: number) {
    const id = fromId ?? chatId;
    this.log({ event: "telegram_refused", chatId, fromId: id });
    return this.say(chatId, refusalText(id, (this.deps.allowedUsers?.size ?? 0) > 0, this.deps.pair !== undefined));
  }

  private async cancelAll() {
    const stopped = await Promise.all([...this.deps.allowedChats].map(chatId => this.cancelChat(chatId)));
    return stopped.filter((runId): runId is string => runId !== undefined);
  }

  private async cancelChat(chatId: number) {
    const chat = this.chat(chatId), runId = chat.activeRunId;
    if (!runId) return undefined;
    try { await this.deps.client.cancel(runId, { signal: AbortSignal.timeout(10_000) }); }
    catch (error) { this.log({ event: "telegram_cancel_failed", runId, error: message(error) }); return undefined; }
    await this.followers.get(runId);
    if (chat.activeRunId === runId) {
      delete chat.activeRunId;
      delete chat.waitingRunId;
      delete chat.deliveredParts;
      this.notified.delete(runId);
      await this.approvals.closeCards(chatId, chat, "⏹ Pekerjaan dibatalkan.");
      await this.persist();
    }
    return runId;
  }

  private chat(chatId: number): ChatState { return this.state.chats[String(chatId)] ??= {}; }
  private persist() {
    // Polling, run followers and the kill switch can all write the same state.
    const saved = this.pendingSave.then(() => this.deps.store.save(this.state));
    this.pendingSave = saved.catch(() => undefined);
    return saved;
  }
  private async say(chatId: number, text: string) { await this.deps.api.send(chatId, text); }
  private log(event: Record<string, unknown>) { (this.deps.log ?? (value => console.log(JSON.stringify(value))))(event); }
}

function message(error: unknown) { return error instanceof Error ? error.message.slice(0, 300) : "unknown error"; }
