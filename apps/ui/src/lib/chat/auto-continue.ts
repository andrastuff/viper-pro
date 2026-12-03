import type { ChatMessage } from "./types";

/** Text sent when continuing a run that stopped at a step/token/time limit (the engine resumes from saved progress). */
export const CONTINUE_TEXT = "lanjut";
export const AUTO_CONTINUE_CHOICES = [0, 3, 10] as const;
export const AUTO_CONTINUE_DELAY_MS = 4000;

/** Same wording the engine uses for limit notices (also used to render the alert). */
export function isLimitNotice(text: string): boolean {
  if (!text) return false;
  return /pekerjaan dihentikan karena (mencapai )?batas/i.test(text) ||
    (/batas (token|waktu|langkah|anggaran|output|ukuran konteks|konteks)/i.test(text) && /ketik\s+(\*\*)?lanjut(\*\*)?/i.test(text));
}

export function isTokenBudgetNotice(text: string): boolean {
  return /pekerjaan dihentikan karena (?:mencapai )?batas token\b/i.test(text)
    || (isLimitNotice(text) && /batas (?:token|anggaran)\b/i.test(text));
}

export function isContextLimitNotice(text: string): boolean {
  return isLimitNotice(text) && /batas (?:ukuran )?konteks\b/i.test(text);
}

/** History may merge the engine notice with the preceding answer. */
export function splitContextLimitNotice(text: string): { answer: string; notice: string } | undefined {
  const paragraphs = text.trim().split(/\r?\n\r?\n/);
  const notice = paragraphs.pop() ?? "";
  return isContextLimitNotice(notice) ? { answer: paragraphs.join("\n\n"), notice } : undefined;
}

export function limitNoticeDetails(text: string): { readonly label: string; readonly subtitle: string; readonly retrySafe: boolean } {
  if (isContextLimitNotice(text)) {
    return { label: "Permintaan terlalu besar", subtitle: "· Progres tersimpan", retrySafe: false };
  }
  if (/batas waktu/i.test(text)) return { label: "Batas waktu tercapai", subtitle: "· Progres tersimpan", retrySafe: true };
  if (/batas (?:token|anggaran|output)/i.test(text)) return { label: "Batas token tercapai", subtitle: "· Progres tersimpan", retrySafe: true };
  return { label: "Batas langkah tercapai", subtitle: "· Progres tersimpan", retrySafe: true };
}

const isContinue = (message: ChatMessage) => message.role === "user" && message.text.trim().toLowerCase() === CONTINUE_TEXT;

/**
 * Whether the UI may send "lanjut" by itself for this limit notice. Only for the newest message, and only while the
 * chain of limit stops since the user's last real request is within `max`, so a task that never finishes cannot loop
 * forever and spend budget unattended.
 */
export function autoContinueAllowed(messageId: string, messages: readonly ChatMessage[], max: number): boolean {
  if (max <= 0) return false;
  const index = messages.findIndex((message) => message.id === messageId);
  if (index === -1 || index !== messages.length - 1) return false;
  let stops = 0;
  for (let i = index; i >= 0; i -= 1) {
    const message = messages[i]!;
    if (message.role === "user" && !isContinue(message)) break;
    if (message.role === "assistant" && isLimitNotice(message.text)) stops += 1;
  }
  return stops <= max;
}

/**
 * Auto-continue only for a limit that was just reached. Without this, opening an old conversation whose last message is
 * a limit notice continued it by itself a few seconds later (spending budget nobody asked for).
 */
export const AUTO_CONTINUE_FRESH_MS = 2 * 60_000;
export const isFreshLimit = (createdAt: number, now: number = Date.now()) => now - createdAt < AUTO_CONTINUE_FRESH_MS;

/** One automatic "lanjut" per limit notice across tabs: the first tab to claim it sends, the others skip. */
export function claimAutoContinue(messageId: string, storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage()): boolean {
  if (!storage) return true;
  const key = `viper:auto-continue:${messageId}`;
  if (storage.getItem(key)) return false;
  storage.setItem(key, String(Date.now()));
  return true;
}

function safeStorage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}
