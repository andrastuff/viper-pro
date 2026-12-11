import type { ApprovalView, ContentBlock } from "viper-engine";
import type { BotCommand, InlineButton } from "./api.js";

const LIMIT = 4000; // Telegram allows 4096 characters per message
const SECRET_KEY = /pass(word)?|secret|token|api[_-]?key|authorization|cookie/i;

export function messageText(content: readonly ContentBlock[] | undefined): string {
  return (content ?? []).flatMap(block => block.type === "text" ? [block.text] : []).join("\n").trim();
}

/** Splits long answers on paragraph/line boundaries where possible. */
export function chunks(text: string, size = LIMIT): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > size) {
    const window = rest.slice(0, size);
    const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"));
    const edge = cut > size / 2 ? cut : size;
    const at = edge > 1 && /[\uD800-\uDBFF]/.test(rest[edge - 1]!) ? edge - 1 : edge;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function redact(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") return typeof value === "string" && value.length > 300 ? value.slice(0, 300) + "…" : value;
  if (depth > 4) return "…";
  if (Array.isArray(value)) return value.slice(0, 20).map(item => redact(item, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, SECRET_KEY.test(key) ? "***" : redact(item, depth + 1)]));
}

export function approvalText(approval: ApprovalView): string {
  const args = JSON.stringify(redact(approval.arguments), null, 1).slice(0, 1500);
  const until = new Date(approval.expiresAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  return `🔐 Persetujuan diperlukan\nTool: ${approval.proposal.tool.name}\n${args}\nBerlaku sampai ${until}.`;
}

/** Where an "always allow" tap takes effect: the whole account, or DM and Web while the group keeps asking. */
export type AlwaysOffer = "account" | "group";

export function approvalButtons(approvalId: string, offerAlways?: AlwaysOffer): InlineButton[][] {
  const rows: InlineButton[][] = [[{ text: "✅ Setujui", callback_data: `ok:${approvalId}` }, { text: "❌ Tolak", callback_data: `no:${approvalId}` }]];
  if (offerAlways) rows.push([{ text: offerAlways === "group" ? "Selalu izinkan di DM & Web (pemilik)" : "✅ Selalu izinkan (semua chat)",
    callback_data: `aa:${approvalId}` }]);
  return rows;
}

const APPROVAL_ACTIONS = { ok: "accept", no: "reject", aa: "always" } as const;
export function parseCallback(data: string | undefined) {
  const match = /^(ok|no|aa):([A-Za-z0-9_-]{1,60})$/.exec(data ?? "");
  return match ? { decision: APPROVAL_ACTIONS[match[1] as keyof typeof APPROVAL_ACTIONS], approvalId: match[2]! } : undefined;
}

export const BOT_COMMANDS: readonly BotCommand[] = [
  { command: "new", description: "Mulai percakapan baru" },
  { command: "status", description: "Status Viper saat ini" },
  { command: "model", description: "Ganti model AI" },
  { command: "mode", description: "Pilih Cepat, Seimbang, atau Mendalam" },
  { command: "izinkan", description: "Selalu izinkan tool tanpa bertanya" },
  { command: "tanya", description: "Kembali minta izin sebelum tool" },
  { command: "stop", description: "Hentikan pekerjaan dan jeda Viper" },
  { command: "resume", description: "Aktifkan Viper lagi" },
  { command: "id", description: "Tampilkan chat ID Anda" },
  { command: "help", description: "Daftar perintah" },
];

export const HELP = [
  "Viper Pro di Telegram.",
  "Kirim pesan biasa untuk memberi tugas.",
  "/new  mulai percakapan baru",
  "/stop hentikan pekerjaan yang berjalan dan jeda Viper (kill switch)",
  "/resume  aktifkan lagi",
  "/status  status saat ini",
  "/model  ganti model AI",
  "/mode  pilih Cepat, Seimbang, atau Mendalam",
  "/izinkan  selalu izinkan tool tanpa bertanya (berlaku di Web, DM, dan grup)",
  "/tanya  minta izin lagi sebelum menjalankan tool",
  "/id  tampilkan chat ID Anda",
].join("\n");

export const GROUP_HELP = [
  "Viper Pro di grup.",
  "Sebut @bot atau balas pesan saya untuk bertanya. Setelah itu percakapan tetap terbuka tanpa mention sampai lama tidak aktif.",
  "/new  mulai percakapan baru di grup ini",
  "/stop  hentikan pekerjaan di grup ini",
  "/status  status grup ini",
  "/model  ganti model AI (pemilik)",
  "/mode  pilih mode berpikir (pemilik)",
  "/izinkan  selalu izinkan tool tanpa bertanya (pemilik)",
  "/tanya  minta izin lagi sebelum menjalankan tool (pemilik)",
  "/nonaktifkan  cabut Viper dari grup (pemilik)",
].join("\n");

export function refusalText(id: number, restrictUsers: boolean, canPair: boolean): string {
  if (restrictUsers) {
    return `⛔ Akses ditolak. User ID Telegram Anda: ${id}.\nHubungi pemilik bot untuk memeriksa daftar pengguna yang diizinkan.`;
  }
  return canPair
    ? 'Chat ini belum terhubung. Buka Viper → Pengaturan → Plugins → Telegram, lalu tekan "Buka di Telegram".'
    : `Akses ditolak. Chat ID Anda: ${id}. Minta pemilik Viper menambahkannya ke VIPER_TELEGRAM_ALLOWED_CHAT_IDS.`;
}
