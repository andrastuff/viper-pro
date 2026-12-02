export const CONTINUE_TEXT = "lanjut";

export type ContinueDecision = "continue" | "exhausted" | "none";

/** `used`: automatic continues already sent since the user's last real request. */
export function continueDecision(confirmedLimit: boolean, used: number, max: number): ContinueDecision {
  if (!confirmedLimit) return "none";
  return used < max ? "continue" : "exhausted";
}

export function parseAutoContinue(raw: string | undefined, fallback = 3): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 10) throw new Error("Invalid auto-continue limit (0-10)");
  return value;
}
