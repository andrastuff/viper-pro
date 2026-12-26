import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { InlineButton } from "./api.js";
import type { ChatState } from "./state.js";

export function telegramWebUrl(env: NodeJS.ProcessEnv): string | undefined {
  const value = env.VIPER_TELEGRAM_WEB_URL?.trim() || env.VIPER_PUBLIC_URL?.trim();
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return undefined;
    return url.origin;
  } catch { return undefined; }
}

export function webChatLink(base: string | undefined, conversationId?: string, settings = false) {
  if (!base) return undefined;
  const path = conversationId ? `/chat/${encodeURIComponent(conversationId)}` : "/chat";
  return new URL(settings ? `${path}?settings=general` : path, base).href;
}

export function stopRunId(data?: string) {
  return /^stop:([\w.-]{1,59})$/.exec(data ?? "")?.[1];
}

export function stopButton(runId?: string): InlineButton[] {
  return runId && stopRunId(`stop:${runId}`) ? [{ text: "⏹ Hentikan tugas ini", callback_data: `stop:${runId}` }] : [];
}

export const ASK_APPROVAL_MODE = "approval:ask";
export const ALLOW_APPROVAL_MODE = "approval:always";
export const RISKY_APPROVAL_MODE = "approval:risky";

/** Tap targets that switch the account-wide approval mode; owner-only inside a group. */
export function approvalModeCallback(data?: string): ApprovalMode | undefined {
  if (data === ASK_APPROVAL_MODE) return "ask";
  if (data === ALLOW_APPROVAL_MODE) return "always_allow";
  if (data === RISKY_APPROVAL_MODE) return "ask_risky";
  return undefined;
}

export const MODE_COMMANDS: Readonly<Record<string, ApprovalMode>> = { "/izinkan": "always_allow", "/tanya": "ask", "/aman": "ask_risky" };

const MODE_LABELS: Readonly<Record<ApprovalMode, string>> = { ask: "Tanya izin", ask_risky: "Tanya yang berbahaya", always_allow: "Selalu izinkan" };
export function modeLabel(mode: ApprovalMode | undefined) {
  return mode ? MODE_LABELS[mode] : "Belum dapat dibaca";
}

const MODE_BUTTONS: readonly { readonly mode: ApprovalMode; readonly button: InlineButton }[] = [
  { mode: "ask", button: { text: "↩️ Kembali ke Tanya izin", callback_data: ASK_APPROVAL_MODE } },
  { mode: "ask_risky", button: { text: "🛡 Tanya yang berbahaya saja", callback_data: RISKY_APPROVAL_MODE } },
  { mode: "always_allow", button: { text: "✅ Selalu izinkan", callback_data: ALLOW_APPROVAL_MODE } },
];

/** One account-wide switch (Web, DM and groups); inside a group only the owner may tap it. */
export function modeButtons(mode: ApprovalMode | undefined, canChange: boolean, _scope: "dm" | "group" = "dm"): InlineButton[] {
  if (!canChange || !mode) return [];
  return MODE_BUTTONS.filter(entry => entry.mode !== mode).map(entry => entry.button);
}

function activityLabel(chat: ChatState, approvals: number): string {
  if (!chat.activeRunId) return "Tidak ada tugas aktif";
  if (chat.waitingRunId) return "Menunggu jawaban";
  return approvals ? "Menunggu persetujuan" : "Sedang berjalan";
}

function statusLines(chat: ChatState, paused: boolean, maxAutoContinue: number, mode: ApprovalMode | undefined, canChangeMode: boolean,
  scope: "dm" | "group" = "dm") {
  const approvals = Object.keys(chat.approvalCards ?? {}).length;
  const groupNote = scope === "group" ? ["Di grup, hanya pemilik yang bisa mengubah mode."] : [];
  return [paused ? "⏸ Viper dijeda" : "▶️ Viper aktif", activityLabel(chat, approvals), `Mode persetujuan: ${modeLabel(mode)}`,
    ...groupNote,
    ...(canChangeMode ? ["Ubah dengan /izinkan, /aman, atau /tanya."] : ["Ubah mode persetujuan di Pengaturan Web → Umum."]),
    `Persetujuan menunggu: ${approvals}`, `Lanjut otomatis: maksimal ${maxAutoContinue} kali per permintaan.`];
}

export function statusMessage(chat: ChatState, paused: boolean, maxAutoContinue: number, mode: ApprovalMode | undefined,
  webUrl?: string, modeRow: readonly InlineButton[] = [], scope: "dm" | "group" = "dm") {
  const settings = webChatLink(webUrl, undefined, true);
  const buttons = [...stopButton(chat.activeRunId), ...modeRow];
  if (settings) buttons.push({ text: "Buka pengaturan", url: settings });
  return {
    text: statusLines(chat, paused, maxAutoContinue, mode, modeRow.length > 0 || Boolean(webUrl), scope).join("\n"),
    buttons: buttons.length ? buttons.map(button => [button]) : undefined,
  };
}