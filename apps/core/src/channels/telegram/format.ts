import type { ApprovalView, ContentBlock } from "viper-engine";
import type { BotCommand, InlineButton } from "./api.js";
import { approvalView } from "./approval-view.js";
import { riskReason, riskyParts } from "../../runtime/risky-approval.js";

const TIME_ZONE = process.env.TZ || "Asia/Jakarta";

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

/** Half an emoji left by clipping would make Telegram refuse the whole message. */
const BROKEN_EMOJI = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** Telegram refuses more than 4096 characters; the rest is room for the heading and the decision label. */
const CARD_MAX = 3800;

/** The readable card body; for long commands the risky parts come first so clipping can never hide them. */
function approvalLines(approval: ApprovalView) {
  const [label, ...rest] = approvalView(approval.proposal.tool.name, redact(approval.arguments)).lines;
  const parts = riskyParts(approval);
  const shown = parts.slice(0, 6).map(part => `   ${part}`);
  if (parts.length > 6) shown.push(`   … (+${parts.length - 6} bagian berisiko lagi)`);
  const args = approval.arguments as Record<string, unknown>;
  const cut = ([["command", "perintah"], ["code", "kode"]] as const).flatMap(([key, name]) => {
    const text = args[key];
    return typeof text === "string" && text.length > 300 ? [`(${name} dipotong, total ${text.length} karakter)`] : [];
  });
  const top = [label!, ...(shown.length ? ["⚠️ Bagian berisiko:", ...shown, "Perintah:"] : [])], end = [...cut, rest.at(-1)!];
  const room = CARD_MAX - [...top, ...end].join("\n").length, body = rest.slice(0, -1).join("\n");
  const middle = body.length > room ? `${body.slice(0, Math.max(0, room - 2))}…` : body;
  return [...top, ...(middle ? [middle] : []), ...end].map(line => line.replace(BROKEN_EMOJI, ""));
}

export function approvalText(approval: ApprovalView): string {
  const until = new Date(approval.expiresAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });
  const lines = approvalLines(approval), reason = riskReason(approval);
  return [`🔐 Izin diperlukan${reason ? `: ${reason}` : ""}`, ...lines.slice(0, -1), `⏱ Berlaku sampai ${until}`, lines.at(-1)!].join("\n");
}

/** What stays visible on a decided card, so the chat keeps a record of what was allowed or refused. */
export function approvalSummary(approval: ApprovalView): string {
  const text = approvalLines(approval).join("\n");
  return text.length > 2500 ? `${text.slice(0, 2499).replace(/[\uD800-\uDBFF]$/u, "")}…` : text;
}

/** Where an "always allow" tap takes effect: the whole account, or DM and Web while the group keeps asking. */
export type AlwaysOffer = "account" | "group";

export function approvalButtons(approvalId: string, offerAlways?: AlwaysOffer, group = 1): InlineButton[][] {
  const rows: InlineButton[][] = [[{ text: "✅ Setujui", callback_data: `ok:${approvalId}` }, { text: "❌ Tolak", callback_data: `no:${approvalId}` }]];
  if (group > 1) rows.push([{ text: `✅ Setujui semua (${group})`, callback_data: `al:${approvalId}` }]);
  if (offerAlways) rows.push([{ text: offerAlways === "group" ? "Akses penuh di DM & Web (pemilik)" : "⚡ Akses penuh (semua chat)",
    callback_data: `aa:${approvalId}` }]);
  return rows;
}

const APPROVAL_ACTIONS = { ok: "accept", no: "reject", aa: "always", al: "all" } as const;
export function parseCallback(data: string | undefined) {
  const match = /^(ok|no|aa|al):([A-Za-z0-9_-]{1,60})$/.exec(data ?? "");
  return match ? { decision: APPROVAL_ACTIONS[match[1] as keyof typeof APPROVAL_ACTIONS], approvalId: match[2]! } : undefined;
}

export const BOT_COMMANDS: readonly BotCommand[] = [
  { command: "new", description: "Mulai percakapan baru" },
  { command: "status", description: "Status Viper saat ini" },
  { command: "model", description: "Ganti model AI" },
  { command: "mode", description: "Pilih Cepat, Seimbang, atau Mendalam" },
  { command: "jadwal", description: "Lihat atau batalkan lanjutan terjadwal" },
  { command: "ketat", description: "Mode Ketat: tanya sebelum aksi" },
  { command: "standar", description: "Mode Standar: tanya yang berisiko saja" },
  { command: "penuh", description: "Akses penuh tanpa bertanya" },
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
  "/model  ganti model AI (kunci API: .env atau tersimpan)",
  "/mode  pilih Cepat, Seimbang, atau Mendalam",
  "/jadwal  lihat atau batalkan lanjutan terjadwal",
  "/ketat  tanya sebelum aksi",
  "/standar  tanya hanya sebelum aksi berisiko",
  "/penuh  akses penuh tanpa bertanya",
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
  "/ketat  tanya sebelum aksi (pemilik)",
  "/standar  tanya hanya sebelum aksi berisiko (pemilik)",
  "/penuh  akses penuh tanpa bertanya (pemilik)",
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
