/**
 * Server-side auto-continue (PLAN 13.5 / 16.x). The engine ends a run that reaches a configured limit (steps, tool
 * calls, output...) with a notice asking the user to type "lanjut". Channels without a browser (Telegram, schedules)
 * continue by themselves, bounded per user request so an endless task cannot spend budget unattended.
 */
export const CONTINUE_TEXT = "lanjut";

const NOTICE = /pekerjaan dihentikan karena (mencapai )?batas/i;

export function isLimitNotice(text: string | undefined): boolean {
  return typeof text === "string" && NOTICE.test(text);
}

export type ContinueDecision = "continue" | "exhausted" | "none";

/** `used`: automatic continues already sent since the user's last real request. */
export function continueDecision(finalText: string | undefined, used: number, max: number): ContinueDecision {
  if (!isLimitNotice(finalText)) return "none";
  return used < max ? "continue" : "exhausted";
}

export function parseAutoContinue(raw: string | undefined, fallback = 3): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 10) throw new Error("Invalid auto-continue limit (0-10)");
  return value;
}
