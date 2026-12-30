import type { TelegramBot, TelegramCallback, TelegramMessage } from "./api.js";
import type { ApprovalMode } from "../../auth/approval-mode.js";
import { approvalModeCallback, MODE_COMMANDS, stopRunId } from "./controls.js";
import { isMemoryCallback } from "./memory-offer.js";
import type { GatewayDeps } from "./deps.js";
import { GROUP_HELP } from "./format.js";
import { addressing, GROUP_IDLE_MS, groupCommand, groupOpen, isGroupType, senderLabel, textOf, touchGroup, withQuote, type GroupCommand } from "./groups.js";
import type { ChatState, GatewayState } from "./state.js";
import { hasAttachment } from "./inbound-media.js";

/** What the router needs from the gateway; keeps group rules separate from DM handling. */
export interface GroupHost {
  readonly deps: Pick<GatewayDeps, "allowedChats" | "allowedUsers" | "openGroups" | "groupIdleMs" | "now" | "api" | "inbox" | "inboundDir">;
  state(): GatewayState;
  chat(chatId: number): ChatState;
  persist(): Promise<unknown>;
  say(chatId: number, text: string): Promise<void>;
  forbidden(userId?: number): boolean;
  paused(): boolean;
  userText(chatId: number, text: string, updateId: number, label: string): Promise<unknown>;
  /** Downloads the message's (or replied-to message's) photo/document and prefixes the prompt with its path. */
  attach(msg: TelegramMessage, text: string): Promise<string>;
  /** Empties the queue, then cancels the run, including a scheduled one that was not picked up yet. */
  halt(chatId: number): Promise<{ readonly run: "cancelled" | "finished" | undefined; readonly queued: number }>;
  newChat(chatId: number, chat: ChatState): Promise<unknown>;
  resume(): Promise<unknown>;
  /** Account-wide approval mode; in a group only the owner reaches `mode` (see `command`). */
  mode(chatId: number, mode?: ApprovalMode, queryId?: string): Promise<unknown>;
  effort(chatId: number): Promise<unknown>;
  models(chatId: number): Promise<unknown>;
  log(event: Record<string, unknown>): void;
}

function stopText(run: "cancelled" | "finished" | undefined, chat: ChatState) {
  if (run === "cancelled") return "⏹ Pekerjaan di grup ini dihentikan. Sebut saya lagi untuk melanjutkan.";
  if (run === "finished") return "Pekerjaan itu sudah selesai. Hasilnya tetap dikirim.";
  return chat.activeRunId ? "⚠️ Penghentian belum berhasil. Coba /stop lagi." : "Tidak ada pekerjaan yang berjalan di grup ini.";
}

type Mine = Extract<GroupCommand, { kind: "mine" }>;

/**
 * Telegram groups. The owner (the paired private chat's user) activates a group with /aktifkan; unregistered groups,
 * strangers and bots get no reply. A mention or a reply to Viper opens a conversation that stays open for follow-ups
 * without a mention until it has been idle for `groupIdleMs`. Tool approvals in a group are never automatic.
 */
export class TelegramGroups {
  private bot: TelegramBot | undefined;

  constructor(private readonly host: GroupHost) {}

  private now() { return (this.host.deps.now ?? Date.now)(); }
  private get idleMs() { return this.host.deps.groupIdleMs ?? GROUP_IDLE_MS; }
  isGroup(chatId: number) { return Boolean(this.host.state().groups?.[String(chatId)]); }
  chatIds(): number[] { return [...new Set([...this.host.deps.allowedChats, ...Object.keys(this.host.state().groups ?? {}).map(Number)])]; }
  /**
   * Groups registered before scheduled runs were followed have a run cursor that never moved: forget it, so following
   * starts at the newest run instead of posting old answers again.
   */
  followSchedules() {
    const { groups, chats } = this.host.state();
    for (const [id, info] of Object.entries(groups ?? {})) {
      if (info.followsSchedules) continue;
      groups![id] = { ...info, followsSchedules: true };
      delete chats[id]?.runCursor;
      delete chats[id]?.deliveredRunIds;
    }
  }
  /** A private chat id equals its user id, so the owner is whoever the paired private chat belongs to. */
  isOwner(userId?: number) { return userId !== undefined && this.host.deps.allowedChats.has(userId) && !this.host.forbidden(userId); }
  /** An empty user list never means "everyone" in a group: then only the owner may speak, unless the bot is an analyst (`openGroups`). */
  allowed(userId?: number) {
    return userId !== undefined && (this.host.deps.openGroups === true || this.isOwner(userId) || Boolean(this.host.deps.allowedUsers?.has(userId)));
  }

  callbackAllowed(chatId: number, actorId?: number) { return this.isGroup(chatId) && this.allowed(actorId); }

  /** Buttons that change account-wide approval behaviour or approve a tool call are owner-only in a group. */
  callbackRefusal(query: TelegramCallback, chatType?: string): string | undefined {
    if (!isGroupType(chatType)) return undefined;
    if (approvalModeCallback(query.data)) {
      return this.isOwner(query.from.id) ? undefined : "Hanya pemilik yang bisa mengubah mode persetujuan.";
    } 
    // A group's memory card is decided by its members (the card itself is scoped to that group).
    const open = stopRunId(query.data) || query.data?.startsWith("ask:") || isMemoryCallback(query.data) || this.isOwner(query.from.id);
    return open ? undefined : "Hanya pemilik yang bisa memutuskan persetujuan.";
  }

  /** An answer was just delivered: keep the conversation open for follow-ups. */
  reopen(chatId: number) {
    if (!this.isGroup(chatId)) return;
    touchGroup(this.host.chat(chatId), this.now(), this.idleMs);
    void this.host.persist().catch(() => undefined);
  }

  async message(msg: TelegramMessage, updateId: number) {
    const heard = await this.hear(msg);
    if (!heard) return;
    const { bot, command, fromId } = heard;
    if (!this.isGroup(msg.chat.id)) return command?.name === "/aktifkan" && this.isOwner(fromId) ? this.register(msg, bot) : undefined;
    if (!this.allowed(fromId)) return; // silent: no run, no reply
    return command ? this.command(msg.chat.id, command, fromId) : this.talk(msg, bot, updateId);
  }

  /** Drops bots (loop guard), commands meant for another bot, and everything while the bot's own username is unknown. */
  private async hear(msg: TelegramMessage) {
    const fromId = msg.from?.id;
    if (fromId === undefined || msg.from?.is_bot) return undefined;
    const bot = await this.identity();
    const command = bot ? groupCommand(textOf(msg), bot) : undefined;
    if (!bot || command?.kind === "other") return undefined;
    return { bot, command, fromId };
  }

  private async identity() {
    try { this.bot ??= await this.host.deps.api.me?.(); }
    catch (error) { this.host.log({ event: "telegram_me_failed", error: error instanceof Error ? error.message.slice(0, 300) : "unknown error" }); }
    return this.bot;
  }

  private async talk(msg: TelegramMessage, bot: TelegramBot, updateId: number) {
    const { host } = this, chatId = msg.chat.id, chat = host.chat(chatId), to = addressing(msg, bot), now = this.now();
    const direct = to.mentioned || to.replyToBot;
    if (!direct && (to.toSomeoneElse || !groupOpen(chat, now))) return;
    if (host.paused()) return direct ? host.say(chatId, "⏸ Viper sedang dijeda. Pemilik bisa mengaktifkan lagi dengan /resume.") : undefined;
    touchGroup(chat, now, this.idleMs);
    if (!to.text && !to.quoted && !hasAttachment(msg, host.deps)) { await host.persist(); return host.say(chatId, "Saya di sini. Tulis pertanyaan atau tugasnya."); }
    return this.forward(msg, to, updateId);
  }

  private async forward(msg: TelegramMessage, to: ReturnType<typeof addressing>, updateId: number) {
    const prompt = await this.host.attach(msg, withQuote(to.text, to.quoted));
    return prompt ? this.host.userText(msg.chat.id, prompt, updateId, senderLabel(msg.from!)) : undefined;
  }

  private async register(msg: TelegramMessage, bot: TelegramBot) {
    const { host } = this, chatId = msg.chat.id, state = host.state();
    state.groups = { ...state.groups, [String(chatId)]: { registeredAt: this.now(), registeredBy: msg.from!.id, ...(msg.chat.title ? { title: msg.chat.title } : {}) } };
    this.followSchedules();
    await host.persist();
    host.log({ event: "telegram_group_registered", chatId, fromId: msg.from!.id });
    const others = [...(host.deps.allowedUsers ?? [])].filter(id => !host.deps.allowedChats.has(id)).length;
    const lines = ["✅ Viper aktif di grup ini.",
      `Sebut @${bot.username} atau balas pesan saya untuk bertanya. Setelah itu percakapan tetap terbuka tanpa mention sampai ${Math.round(this.idleMs / 60_000)} menit tanpa aktivitas.`,
      host.deps.openGroups ? "Semua anggota grup ini boleh bertanya dan melihat jawabannya. Batasi siapa yang bisa menambah anggota."
        : `Yang boleh memberi perintah: pemilik${others ? ` + ${others} pengguna terdaftar` : " saja"}. Persetujuan tool hanya bisa diberikan pemilik.`,
      "Perintah: /new /stop /status /nonaktifkan"];
    if (bot.can_read_all_group_messages === false) {
      lines.push("⚠️ Privacy mode bot masih aktif, jadi pesan tanpa mention tidak terbaca. Matikan lewat @BotFather → /setprivacy → Disable, lalu keluarkan dan masukkan lagi bot ke grup.");
    }
    await host.say(chatId, lines.join("\n"));
  }

  private command(chatId: number, { name }: Mine, fromId: number) {
    const { host } = this, chat = host.chat(chatId), owner = this.isOwner(fromId);
    const handlers: Record<string, () => Promise<unknown> | undefined> = {
      "/nonaktifkan": () => owner ? this.deactivate(chatId, chat) : undefined,
      "/new": () => host.newChat(chatId, chat),
      "/stop": () => this.stop(chatId, chat),
      "/resume": () => owner ? host.resume().then(() => host.say(chatId, "▶️ Viper aktif lagi.")) : undefined,
      "/status": () => host.say(chatId, this.status(chat)),
      "/id": () => host.say(chatId, `Chat ID: ${chatId}`),
      "/model": () => owner ? host.models(chatId) : host.say(chatId, "Hanya pemilik yang bisa mengganti model."),
      "/mode": () => owner ? host.effort(chatId) : host.say(chatId, "Hanya pemilik yang bisa mengubah mode berpikir."),
      "/effort": () => owner ? host.effort(chatId) : host.say(chatId, "Hanya pemilik yang bisa mengubah mode berpikir."),
      ...Object.fromEntries(Object.entries(MODE_COMMANDS).map(([name, value]) => [name,
        () => owner ? host.mode(chatId, value) : host.say(chatId, "Hanya pemilik yang bisa mengubah mode persetujuan.")])),
      "/aktifkan": () => host.say(chatId, "Viper sudah aktif di grup ini."),
    };
    return (handlers[name] ?? (() => host.say(chatId, GROUP_HELP)))();
  }

  /** This group only: it never pauses the account or touches the owner's private chat. */
  private async stop(chatId: number, chat: ChatState) {
    const { run, queued } = await this.host.halt(chatId);
    delete chat.stickyUntil;
    await this.host.persist();
    const dropped = queued ? ` ${queued} pesan antrean dibuang.` : "";
    await this.host.say(chatId, `${stopText(run, chat)}${dropped}`);
  }

  private async deactivate(chatId: number, chat: ChatState) {
    await this.host.halt(chatId);
    delete this.host.state().groups?.[String(chatId)];
    delete chat.stickyUntil;
    await this.host.persist();
    await this.host.say(chatId, "⏹ Viper dinonaktifkan di grup ini. Pemilik bisa mengaktifkan lagi dengan /aktifkan.");
  }

  private status(chat: ChatState) {
    const minutes = Math.ceil(Math.max(0, (chat.stickyUntil ?? 0) - this.now()) / 60_000);
    const open = minutes > 0 ? `Percakapan terbuka: ±${minutes} menit lagi tanpa mention` : chat.waitingRunId ? "Percakapan terbuka (menunggu jawaban)"
      : `Percakapan tertutup: sebut @${this.bot?.username ?? "bot"} atau balas pesan saya.`;
    return [this.host.paused() ? "⏸ Viper dijeda" : "▶️ Viper aktif di grup ini", chat.activeRunId ? "Tugas: sedang berjalan" : "Tugas: tidak ada",
      ...(chat.queue?.length ? [`Antrean: ${chat.queue.length} pesan`] : []), open,
      "Persetujuan tool: hanya pemilik. Mode: /ketat, /standar, atau /penuh (pemilik)."].join("\n");
  }
}
