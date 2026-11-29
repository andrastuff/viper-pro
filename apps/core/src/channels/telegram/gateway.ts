import type { ApprovalView, EngineClientPort } from "viper-engine";
import type { TelegramCallback, TelegramPort, TelegramUpdate } from "./api.js";
import type { ChatState, GatewayState, StateStore } from "./state.js";
import { approvalButtons, approvalText, BOT_COMMANDS, chunks, HELP, parseCallback } from "./format.js";
import { followRun, type FollowOptions } from "./runs.js";
import { CONTINUE_TEXT, continueDecision } from "../continue.js";

type Client = Pick<EngineClientPort, "createConversation" | "startRun" | "run" | "cancel" | "decideApproval">;
export interface GatewayDeps {
  readonly api: TelegramPort;
  readonly client: Client;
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
  readonly follow?: FollowOptions;
  /** Token usage report text for /usage (optional; wired by the supervisor). */
  readonly usage?: () => Promise<string>;
  /** /model: without arg lists models; with arg (`model` or `provider/model`) selects it. Returns the reply text. */
  readonly model?: (choice?: string) => Promise<string>;
  /** Active/pending follow-ups of a conversation (scheduler runs are not started by this gateway). */
  readonly followups?: (conversationId: string) => Promise<readonly { runId: string | null; phase: "pending" | "running"; dueAt: string; prompt: string }[]>;
  readonly log?: (event: Record<string, unknown>) => void;
}
interface PendingApproval { readonly approval: ApprovalView; readonly chatId: number; readonly runId: string }

/**
 * Telegram -> Viper bridge (PLAN 14.1 with the minimal 14.13 safety layer): allowlisted chats, approvals as inline
 * buttons, /stop as a kill switch, bounded automatic continue. Runs are followed in the background so /stop and
 * approval buttons are handled while a task is still working.
 */
export class TelegramGateway {
  private state: GatewayState = { offset: 0, paused: false, chats: {} };
  private readonly approvals = new Map<string, PendingApproval>();
  private readonly tracking = new Set<string>();
  private readonly background = new Set<Promise<void>>();

  constructor(private readonly deps: GatewayDeps) {}

  async init() { this.state = await this.deps.store.load(); return this; }

  /** Kill switch from outside (Settings → Jeda): same effect as /stop, without a chat message. */
  async setPaused(paused: boolean) {
    this.state.paused = paused;
    if (paused) await this.cancelAll();
    await this.persist();
  }
  get paused() { return this.state.paused; }

  /** One long-poll round. Updates are acknowledged (offset) before handling, so a crash never replays them. */
  async poll(timeoutSec = 25) {
    const updates = await this.deps.api.updates(this.state.offset, timeoutSec);
    for (const update of updates) {
      this.state.offset = update.update_id + 1;
      await this.deps.store.save(this.state);
      await this.handle(update).catch(error => this.log({ event: "telegram_update_failed", error: message(error) }));
    }
    await this.watchFollowups().catch(error => this.log({ event: "telegram_followup_watch_failed", error: message(error) }));
  }

  /** Delivers runs started by the follow-up scheduler: idle chats only, each runId followed once (tracking set). */
  private async watchFollowups() {
    if (!this.deps.followups || this.state.paused) return;
    for (const [id, chat] of Object.entries(this.state.chats)) {
      if (!chat.conversationId || chat.activeRunId) continue;
      const items = await this.deps.followups(chat.conversationId);
      const running = items.find(item => item.phase === "running" && item.runId && !this.tracking.has(item.runId));
      if (!running?.runId) continue;
      const chatId = Number(id);
      await this.say(chatId, "⏰ Tugas terjadwal berjalan…");
      chat.activeRunId = running.runId;
      await this.persist();
      this.follow(chatId, running.runId);
    }
  }

  /** Waits for background run followers (tests and graceful shutdown). */
  async idle() { while (this.background.size) await Promise.allSettled([...this.background]); }

  async handle(update: TelegramUpdate) {
    if (update.callback_query) return this.onCallback(update.callback_query);
    if (update.message?.text) return this.onMessage(update.message, update.update_id);
  }

  private async onMessage(msg: NonNullable<TelegramUpdate["message"]>, updateId: number) {
    if (msg.chat.type !== undefined && msg.chat.type !== "private") return this.say(msg.chat.id, "Viper hanya melayani chat pribadi untuk saat ini.");
    const text = msg.text!.trim(), fromId = msg.from?.id;
    if (this.isUserForbidden(fromId)) return this.refuse(msg.chat.id, fromId);
    if (!this.deps.allowedChats.has(msg.chat.id)) return this.unpaired(msg.chat.id, text, msg.from?.username, fromId);
    if (text.startsWith("/")) return this.command(msg.chat.id, text.split(/\s+/)[0]!.split("@")[0]!.toLowerCase(), text.split(/\s+/).slice(1).join(" ").trim());
    if (this.state.paused) return this.say(msg.chat.id, "⏸ Viper sedang dijeda (kill switch). Ketik /resume untuk mengaktifkan lagi.");
    await this.start(msg.chat.id, text, `tg-${msg.chat.id}-${updateId}`, true);
  }

  private isUserForbidden(fromId?: number): boolean {
    const users = this.deps.allowedUsers;
    return Boolean(users && users.size > 0 && (!fromId || !users.has(fromId)));
  }

  /** Registers the `/` autocomplete menu; failure must never stop polling. */
  async syncCommands() {
    try { await this.deps.api.setCommands?.(BOT_COMMANDS); }
    catch (error) { this.log({ event: "telegram_set_commands_failed", error: message(error) }); }
  }

  private async command(chatId: number, name: string, args = "") {
    const chat = this.chat(chatId);
    const handlers: Record<string, () => unknown> = {
      "/model": () => this.modelCommand(chatId, args),
      "/new": () => this.newCommand(chatId, chat),
      "/schedules": () => this.schedulesCommand(chatId, chat),
      "/usage": () => this.usageCommand(chatId),
      "/retry": () => this.retryCommand(chatId, chat),
      "/stop": () => this.stop(chatId),
      "/resume": () => this.resumeCommand(chatId),
      "/status": () => this.say(chatId, this.status(chat)),
      "/id": () => this.say(chatId, `Chat ID: ${chatId}`),
    };
    return (Object.hasOwn(handlers, name) ? handlers[name]! : () => this.say(chatId, HELP))();
  }

  private async modelCommand(chatId: number, args: string) {
    if (!this.deps.model) return this.say(chatId, "Pemilih model belum tersedia.");
    return this.say(chatId, await this.deps.model(args || undefined).catch(() => "Gagal mengakses model."));
  }

  private async newCommand(chatId: number, chat: ChatState) {
    delete chat.conversationId; chat.autoContinues = 0; await this.persist();
    return this.say(chatId, "🆕 Percakapan baru dimulai.");
  }

  private async schedulesCommand(chatId: number, chat: ChatState) {
    if (!this.deps.followups || !chat.conversationId) return this.say(chatId, "Belum ada jadwal.");
    const items = await this.deps.followups(chat.conversationId).catch(() => []);
    if (!items.length) return this.say(chatId, "Belum ada jadwal. Minta saja, mis. \"ingatkan saya 30 menit lagi cek build\".");
    return this.say(chatId, ["⏰ Jadwal aktif:", ...items.map(item => `• ${item.dueAt} (${item.phase}) — ${item.prompt.slice(0, 80)}`)].join("\n"));
  }

  private async usageCommand(chatId: number) {
    if (!this.deps.usage) return this.say(chatId, "Laporan usage belum tersedia.");
    return this.say(chatId, await this.deps.usage().catch(() => "Gagal mengambil usage."));
  }

  private async retryCommand(chatId: number, chat: ChatState) {
    if (this.state.paused) return this.say(chatId, "⏸ Viper sedang dijeda. Ketik /resume dulu.");
    if (chat.activeRunId) return this.say(chatId, "Masih ada pekerjaan berjalan. Ketik /stop atau tunggu.");
    if (!chat.lastText) return this.say(chatId, "Belum ada pesan untuk diulang.");
    return this.start(chatId, chat.lastText, `tg-${chatId}-retry-${Date.now()}`, true);
  }

  private async resumeCommand(chatId: number) {
    this.state.paused = false; await this.persist();
    return this.say(chatId, "▶️ Viper aktif lagi.");
  }

  private status(chat: ChatState) {
    return [`Status: ${this.state.paused ? "⏸ dijeda" : "▶️ aktif"}`, `Pekerjaan berjalan: ${chat.activeRunId ? "ya" : "tidak"}`,
      `Lanjut otomatis: maks ${this.deps.maxAutoContinue}x per permintaan`, `Persetujuan menunggu: ${this.approvals.size}`].join("\n");
  }

  /** Kill switch: pause every chat, cancel running work, drop pending approvals (they expire on the engine side). */
  private async stop(chatId: number) {
    this.state.paused = true;
    const runs = await this.cancelAll();
    await this.persist();
    this.log({ event: "telegram_kill_switch", chatId, cancelled: runs.length });
    return this.say(chatId, `⏹ Dihentikan. ${runs.length} pekerjaan dibatalkan, Viper dijeda. Ketik /resume untuk melanjutkan.`);
  }

  private async start(chatId: number, text: string, key: string, userRequest: boolean) {
    const chat = this.chat(chatId);
    if (userRequest) { chat.autoContinues = 0; chat.lastText = text; }
    if (!chat.conversationId) chat.conversationId = (await this.deps.client.createConversation({ title: "Telegram" })).conversationId;
    const run = await this.deps.client.startRun(chat.conversationId, { input: { content: [{ type: "text", text }] } }, key);
    chat.activeRunId = run.runId;
    await this.persist();
    this.follow(chatId, run.runId);
  }

  private follow(chatId: number, runId: string) {
    if (this.tracking.has(runId)) return;
    this.tracking.add(runId);
    const task = this.deliver(chatId, runId)
      .catch(error => { this.log({ event: "telegram_follow_failed", runId, error: message(error) }); return this.say(chatId, "⚠️ Gagal mengambil hasil dari Viper. Cek UI atau coba lagi."); })
      .then(() => undefined)
      .finally(() => { this.tracking.delete(runId); this.background.delete(task); });
    this.background.add(task);
  }

  private async deliver(chatId: number, runId: string) {
    const outcome = await followRun(this.deps.client, runId, this.deps.follow);
    if (outcome.kind === "approval") return this.askApprovals(chatId, runId, outcome.approvals);
    if (outcome.kind === "input") return this.say(chatId, `❓ ${outcome.question}`);
    if (outcome.kind === "timeout") return this.say(chatId, "⏳ Masih dikerjakan. Hasil bisa dilihat di UI; ketik /status untuk cek.");
    const chat = this.chat(chatId);
    if (chat.activeRunId === runId) delete chat.activeRunId;
    return this.finish(chatId, runId, outcome.status, outcome.text);
  }

  private async finish(chatId: number, runId: string, status: string, text: string) {
    const chat = this.chat(chatId), used = chat.autoContinues ?? 0, max = this.deps.maxAutoContinue;
    const decision = this.state.paused ? "none" : continueDecision(text, used, max);
    if (decision === "continue") {
      chat.autoContinues = used + 1;
      await this.say(chatId, `⏳ Batas langkah tercapai. Lanjut otomatis (${used + 1}/${max})…`);
      return this.start(chatId, CONTINUE_TEXT, `${runId}-continue`, false);
    }
    await this.persist();
    if (decision === "exhausted") return this.say(chatId, `⏸ Batas langkah tercapai ${max}x berturut-turut. Ketik "lanjut" untuk meneruskan.`);
    if (status === "cancelled") return this.say(chatId, "⏹ Pekerjaan dibatalkan.");
    for (const part of chunks(text || (status === "failed" ? "⚠️ Pekerjaan gagal. Detail ada di UI." : "Selesai."))) await this.say(chatId, part);
  }

  private async askApprovals(chatId: number, runId: string, approvals: readonly ApprovalView[]) {
    for (const approval of approvals) {
      if (approval.status !== "pending" || this.approvals.has(approval.approvalId)) continue;
      this.approvals.set(approval.approvalId, { approval, chatId, runId });
      await this.deps.api.send(chatId, approvalText(approval), approvalButtons(approval.approvalId));
    }
  }

  private isAuthorizedChat(chatId?: number, fromId?: number): boolean {
    if (chatId === undefined || !this.deps.allowedChats.has(chatId)) return false;
    return !this.isUserForbidden(fromId);
  }

  /** The pending approval a button press may decide, or the reason it may not. */
  private callbackTarget(query: TelegramCallback): { chatId: number; decision: "accept" | "reject"; pending: PendingApproval } | string {
    const chatId = query.message?.chat.id;
    if (!this.isAuthorizedChat(chatId, query.from?.id)) return "Akses ditolak.";
    const parsed = parseCallback(query.data);
    const pending = parsed ? this.approvals.get(parsed.approvalId) : undefined;
    if (!parsed || !pending || pending.chatId !== chatId) return "Persetujuan ini tidak dikenal atau sudah kedaluwarsa. Buka UI.";
    if (this.state.paused) return "Viper sedang dijeda. Ketik /resume dulu.";
    return { chatId: chatId!, decision: parsed.decision, pending };
  }

  private async onCallback(query: TelegramCallback) {
    const target = this.callbackTarget(query);
    if (typeof target === "string") return this.deps.api.answer(query.id, target);
    const { chatId, pending } = target, parsed = { decision: target.decision };
    this.approvals.delete(pending.approval.approvalId);
    const { approval } = pending;
    await this.deps.client.decideApproval(approval.approvalId, { expectedRevision: approval.revision, proposal: approval.proposal, decision: parsed.decision });
    const label = parsed.decision === "accept" ? "✅ Disetujui" : "❌ Ditolak";
    await this.deps.api.answer(query.id, label);
    if (query.message) await this.deps.api.edit(chatId, query.message.message_id, `${query.message.text ?? "Persetujuan"}\n\n→ ${label}`).catch(() => undefined);
    this.log({ event: "telegram_approval", chatId, approvalId: approval.approvalId, decision: parsed.decision, tool: approval.proposal.tool.name });
    this.follow(chatId, pending.runId);
  }

  /** Unknown chat: pair with allowedUsers (strict ID allowlist) or valid `/start <code>`. */
  private async unpaired(chatId: number, text: string, username?: string, fromId?: number) {
    if (fromId && this.deps.allowedUsers?.has(fromId)) {
      if (this.deps.pairUser) await this.deps.pairUser(chatId, fromId, username);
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

  private async refuse(chatId: number, fromId?: number) {
    const id = fromId ?? chatId;
    this.log({ event: "telegram_refused", chatId, fromId: id });
    if (this.deps.allowedUsers && this.deps.allowedUsers.size > 0) {
      await this.say(chatId, `⛔ Akses ditolak. User ID Telegram Anda: ${id}.\nAkun Anda belum terdaftar di daftar pengguna yang diizinkan (allowed users).\nMinta pemilik bot untuk mengizinkan User ID ini di chat Viper.`);
      return;
    }
    await this.say(chatId, this.deps.pair
      ? "Chat ini belum terhubung. Buka Viper → Pengaturan → Plugins → Telegram, lalu tekan \"Buka di Telegram\"."
      : `Akses ditolak. Chat ID Anda: ${chatId}. Minta pemilik Viper menambahkannya ke VIPER_TELEGRAM_ALLOWED_USERS.`);
  }

  private async cancelAll() {
    const runs = Object.values(this.state.chats).flatMap(chat => chat.activeRunId ? [chat.activeRunId] : []);
    await Promise.allSettled(runs.map(runId => this.deps.client.cancel(runId)));
    this.approvals.clear();
    return runs;
  }

  private chat(chatId: number): ChatState { return this.state.chats[String(chatId)] ??= {}; }
  private persist() { return this.deps.store.save(this.state); }
  private async say(chatId: number, text: string) { await this.deps.api.send(chatId, text); }
  private log(event: Record<string, unknown>) { (this.deps.log ?? (value => console.log(JSON.stringify(value))))(event); }
}

function message(error: unknown) { return error instanceof Error ? error.message.slice(0, 300) : "unknown error"; }
