import { hostTimezone } from "../runtime/os-clock.js";
import { FollowupError } from "./errors.js";
import { parseOnceRun } from "./schedule-clock.js";

export const MAX_PENDING = 10;
export const MAX_CHAIN = 3;
export const MAX_DELAY_MINUTES = 7 * 24 * 60;
export const MAX_PROMPT_CHARS = 4000;

export interface FollowupView {
  readonly id: string;
  readonly conversationId: string;
  readonly status: "pending" | "started" | "cancelled" | "failed";
  readonly dueAt: string;
  readonly dueAtLocal: string;
  readonly timezone: string;
  readonly chainDepth: number;
  readonly prompt: string;
  readonly runId: string | null;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly error: string | null;
}

export interface CreateFollowupInput {
  readonly prompt: string;
  readonly delayMinutes?: number | undefined;
  readonly at?: string | undefined;
  readonly conversationId?: string | undefined;
}

/** Marks a launch as a Viper-authored note, rather than a new instruction from the user. */
export function followupMessageText(prompt: string, createdAt: string, chainDepth: number): string {
  return `[Lanjutan terjadwal — catatan yang ditulis Viper sendiri pada ${createdAt} (rantai ${chainDepth}/${MAX_CHAIN}), BUKAN pesan pengguna. `
    + `Kerjakan isinya, lalu laporkan hasilnya kepada pengguna.]\n${prompt}`;
}

export function resolveDueAt(input: Pick<CreateFollowupInput, "delayMinutes" | "at">, now: number): number {
  if (input.at !== undefined && input.delayMinutes !== undefined) throw new FollowupError("invalid", "Use either delayMinutes or at, not both.");
  if (input.at !== undefined) return resolveAbsoluteDueAt(input.at, now);
  const delay = input.delayMinutes ?? 0;
  if (!Number.isFinite(delay) || delay < 0 || delay > MAX_DELAY_MINUTES) throw new FollowupError("invalid", `delayMinutes must be 0..${MAX_DELAY_MINUTES}.`);
  return now + Math.round(delay * 60_000);
}

function resolveAbsoluteDueAt(input: string, now: number) {
  let at: number;
  try { at = parseOnceRun(input, hostTimezone()); }
  catch (error) { throw new FollowupError("invalid", `at must be an ISO 8601 date-time. ${error instanceof Error ? error.message : ""}`); }
  if (at > now + MAX_DELAY_MINUTES * 60_000) throw new FollowupError("invalid", "at is more than 7 days ahead.");
  return Math.max(at, now);
}
