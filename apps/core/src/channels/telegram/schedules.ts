import type { InlineButton, TelegramCallback, TelegramPort } from "./api.js";

/** A scheduled follow-up as the Telegram list needs it (never the run or the account). */
export interface PendingFollowup { readonly id: string; readonly dueAt: string; readonly prompt: string; readonly chainDepth?: number }
/** Same account-scoped follow-ups the Web chat shows (GET /api/pro/followups/pending, POST /api/pro/followups/:id/cancel). */
export interface FollowupsPort {
  pending(signal: AbortSignal): Promise<readonly PendingFollowup[]>;
  cancel(id: string, signal: AbortSignal): Promise<{ readonly ok: boolean; readonly message?: string }>;
}

const CANCEL = /^jdc:([0-9a-f-]{36})$/;
const REFRESH = "jdr";
export const isScheduleCallback = (data?: string) => data === REFRESH || CANCEL.test(data ?? "");
const TIME_ZONE = process.env.TZ || "Asia/Jakarta";
const SHOWN = 10;

function when(iso: string, now: number): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const day = (d: Date) => d.toLocaleDateString("id-ID", { timeZone: TIME_ZONE });
  const time = at.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });
  if (day(at) === day(new Date(now))) return time;
  return `${at.toLocaleDateString("id-ID", { day: "2-digit", month: "short", timeZone: TIME_ZONE })} ${time}`;
}

function preview(prompt: string): string {
  const flat = prompt.replace(/\s+/g, " ").trim();
  return flat.length > 90 ? `${flat.slice(0, 89).replace(/[\uD800-\uDBFF]$/u, "")}…` : flat;
}

export function scheduleListView(items: readonly PendingFollowup[], now = Date.now()): { text: string; buttons: InlineButton[][] } {
  if (!items.length) return { text: "⏰ Tidak ada lanjutan terjadwal.", buttons: [] };
  const shown = items.slice(0, SHOWN);
  const lines = shown.map((item, i) => `${i + 1}. 🕒 ${when(item.dueAt, now)} · ${preview(item.prompt)}`);
  if (items.length > SHOWN) lines.push(`… dan ${items.length - SHOWN} lainnya (lihat di Web).`);
  const cancel = shown.map((item, i): InlineButton => ({ text: `❌ Batalkan ${i + 1}`, callback_data: `jdc:${item.id}` }));
  const rows: InlineButton[][] = [];
  for (let i = 0; i < cancel.length; i += 3) rows.push(cancel.slice(i, i + 3));
  rows.push([{ text: "🔄 Muat ulang", callback_data: REFRESH }]);
  return { text: `⏰ Lanjutan terjadwal (${items.length}):\n${lines.join("\n")}`, buttons: rows };
}

/** `/jadwal`: list pending follow-ups of this account and cancel one with a button; the list message is edited in place. */
export class TelegramSchedules {
  constructor(private readonly api: TelegramPort, private readonly port: FollowupsPort | undefined, private readonly signal: () => AbortSignal,
    private readonly now: () => number = Date.now) {}

  async show(chatId: number) {
    if (!this.port) return this.api.send(chatId, "Daftar jadwal belum didukung pada koneksi ini. Gunakan Web.");
    const items = await this.port.pending(this.signal()).catch(() => undefined);
    if (!items) return this.api.send(chatId, "⚠️ Daftar jadwal belum dapat dibaca. Coba lagi sebentar lagi.");
    const view = scheduleListView(items, this.now());
    return this.api.send(chatId, view.text, view.buttons);
  }

  async choose(query: TelegramCallback, chatId: number) {
    const messageId = query.message?.message_id;
    if (!this.port || messageId === undefined) return this.api.answer(query.id, "Daftar kedaluwarsa. Ketik /jadwal lagi.");
    const id = CANCEL.exec(query.data ?? "")?.[1];
    let notice = "Dimuat ulang.";
    if (id) notice = await this.cancelNotice(this.port, id);
    await this.api.answer(query.id, notice).catch(() => undefined);
    const items = await this.port.pending(this.signal()).catch(() => undefined);
    if (!items) return;
    const view = scheduleListView(items, this.now());
    const text = id && notice === "Jadwal dibatalkan." ? `✅ Jadwal dibatalkan.\n\n${view.text}` : view.text;
    await this.api.edit(chatId, messageId, text, view.buttons).catch(() => undefined);
  }

  private async cancelNotice(port: FollowupsPort, id: string) {
    const result = await port.cancel(id, this.signal()).catch(() => ({ ok: false, message: "Gagal menghubungi Viper." }));
    return result.ok ? "Jadwal dibatalkan." : (result.message ?? "Jadwal tidak dapat dibatalkan.").slice(0, 190);
  }
}
