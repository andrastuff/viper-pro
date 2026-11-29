/**
 * Scheduled follow-ups: the agent asks to be woken up later IN THE SAME CONVERSATION ("in 3 minutes, measure the cache", "when this run
 * has finished, run the tests again"). Stored in the database, so they survive a restart; a ticker queues them as an ordinary engine run
 * with a clearly marked user-role message once they are due AND the conversation has no active run. Bounded: at most MAX_PENDING
 * pending per user, and a chain of follow-ups that schedule follow-ups stops at MAX_CHAIN until a human message starts a fresh chain.
 */
export const MAX_PENDING = 10;
export const MAX_CHAIN = 3;
export const MAX_DELAY_MINUTES = 7 * 24 * 60;
export const MAX_PROMPT_CHARS = 4000;

export class FollowupError extends Error {
  constructor(readonly code: "invalid" | "ambiguous" | "not_found" | "limit" | "chain" | "unavailable", message: string) { super(message); }
}

export interface FollowupView {
  readonly id: string;
  readonly conversationId: string;
  readonly status: "pending" | "started" | "cancelled" | "failed";
  readonly dueAt: string;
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

export interface Row {
  id: string; actor_id: string; app_id: string; tenant_key: string; conversation_id: string; source_run_id: string | null;
  prompt: string; due_at: string; chain_depth: number | string; provider: string | null; model: string | null; effort: string | null;
  status: FollowupView["status"]; run_id: string; created_at: string; started_at: string | null; error: string | null;
}

export function view(row: Row): FollowupView {
  return { id: row.id, conversationId: row.conversation_id, status: row.status, dueAt: row.due_at, chainDepth: Number(row.chain_depth),
    prompt: row.prompt, runId: row.status === "started" ? row.run_id : null, createdAt: row.created_at, startedAt: row.started_at, error: row.error };
}

/** The text the scheduled run starts with: marked as the agent's own note, never as something the user said. */
export function followupMessageText(prompt: string, createdAt: string, chainDepth: number): string {
  return `[Lanjutan terjadwal — catatan yang ditulis Viper sendiri pada ${createdAt} (rantai ${chainDepth}/${MAX_CHAIN}), BUKAN pesan pengguna. `
    + `Kerjakan isinya, lalu laporkan hasilnya kepada pengguna.]\n${prompt}`;
}

export function resolveDueAt(input: Pick<CreateFollowupInput, "delayMinutes" | "at">, now: number): number {
  if (input.at !== undefined && input.delayMinutes !== undefined) throw new FollowupError("invalid", "Use either delayMinutes or at, not both.");
  if (input.at !== undefined) {
    const at = Date.parse(input.at);
    if (!Number.isFinite(at)) throw new FollowupError("invalid", "at must be an ISO 8601 date-time, e.g. 2026-11-27T08:00:00Z.");
    if (at > now + MAX_DELAY_MINUTES * 60_000) throw new FollowupError("invalid", "at is more than 7 days ahead.");
    return Math.max(at, now);
  }
  const delay = input.delayMinutes ?? 0;
  if (!Number.isFinite(delay) || delay < 0 || delay > MAX_DELAY_MINUTES) throw new FollowupError("invalid", `delayMinutes must be 0..${MAX_DELAY_MINUTES}.`);
  return now + Math.round(delay * 60_000);
}
