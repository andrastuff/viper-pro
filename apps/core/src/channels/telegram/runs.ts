import type { ApprovalView, DurableEventView, EngineClientPort } from "viper-engine";
import { setTimeout as delay } from "node:timers/promises";
import { messageText } from "./format.js";
import type { ArtifactRun } from "./documents.js";

const TERMINAL = new Set(["completed", "partial", "failed", "cancelled"]);
// These limits have an engine-generated continuation notice when all tool calls are answered.
const CONTINUABLE_LIMITS = new Set(["step_limit", "tool_call_limit", "model_call_limit", "token_limit", "context_input_limit",
  "repetition_limit", "correction_limit", "model_output_limit", "tool_output_limit", "total_output_limit", "tool_search_limit"]);
type RunClient = Pick<EngineClientPort, "run" | "events">;

export type RunOutcome =
  | { readonly kind: "final"; readonly status: string; readonly text: string; readonly confirmedLimit: boolean; readonly failure?: FailureReason | undefined; readonly evidence: ArtifactRun }
  | { readonly kind: "approval"; readonly approvals: readonly ApprovalView[] }
  | { readonly kind: "input"; readonly question: string; readonly revision: number }
  | { readonly kind: "timeout" };

export interface FollowOptions {
  readonly pollMs?: number;
  readonly timeoutMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

type Snapshot = Awaited<ReturnType<EngineClientPort["run"]>>;

/**
 * Why a run stopped, taken from its terminal event. Without it the chat could only say "Pekerjaan gagal", which tells the
 * user nothing: 30 of 300 runs in the ten days to 2026-12-15 ended with an empty final message, so the generic line was
 * the whole story (16 failed, 14 partial). The engine already publishes these fields; they just were not read here.
 */
export interface FailureReason {
  readonly reason?: string;
  readonly modelFailureCode?: string;
  readonly limit?: string;
}

/** What a snapshot means for the chat, or undefined while the run is still working. */
export function outcomeOf(snapshot: Snapshot): RunOutcome | undefined {
  const approvals = snapshot.pendingApprovals?.filter(approval => approval.status === "pending") ?? [];
  if (snapshot.status === "waiting_for_approval" && approvals.length) return { kind: "approval", approvals };
  if (snapshot.status === "waiting_for_input") return { kind: "input", question: snapshot.inputQuestion ?? "Viper membutuhkan masukan Anda.", revision: snapshot.revision };
  if (TERMINAL.has(snapshot.status)) return { kind: "final", status: snapshot.status, text: messageText(snapshot.finalMessage?.content), confirmedLimit: false,
    evidence: { runId: snapshot.runId, conversationId: snapshot.conversationId, lastEventSequence: snapshot.lastEventSequence } };
  return undefined;
}

function continuableLimit(event: DurableEventView, status: string): boolean {
  if (event.type !== `run.${status}` || typeof event.payload.finalMessageId !== "string") return false;
  const reason = event.payload.reason;
  return reason !== null && typeof reason === "object" && "code" in reason && reason.code === "BUDGET_EXCEEDED"
    && "limit" in reason && typeof reason.limit === "string" && CONTINUABLE_LIMITS.has(reason.limit);
}

async function readConfirmedLimit(client: RunClient, snapshot: Snapshot, cursor: string | undefined, stop: AbortSignal): Promise<{ confirmedLimit: boolean; failure?: FailureReason | undefined }> {
  if (snapshot.status !== "partial" && snapshot.status !== "failed") return { confirmedLimit: false };
  if (snapshot.cancelRequestedAt !== undefined) return { confirmedLimit: false };
  const signal = AbortSignal.any([stop, AbortSignal.timeout(5_000)]);
  // Resume from the previous poll when available. A run that ended before the first poll can be replayed from its start.
  for await (const { event } of client.events(snapshot.runId, { signal, ...(cursor ? { cursor } : {}) })) {
    if (event.sequence >= snapshot.lastEventSequence) {
      const confirmedLimit = event.sequence === snapshot.lastEventSequence && continuableLimit(event, snapshot.status);
      return { confirmedLimit, failure: readFailureReason(event, snapshot.status) };
    }
  }
  return { confirmedLimit: false };
}

/**
 * The terminal event's own words about why the run stopped; absent on older runs, hence optional.
 * `reason` arrives as an OBJECT from the engine (`terminalReason` in viper-engine's events/payload.js returns
 * `{ code, message, limit? }`), not as a string: a string-only reader silently produced the bare
 * "⚠️ Pekerjaan gagal. Detail ada di UI." line for every real failure. A string is still accepted because
 * older persisted events and hand-written tests used that shape.
 */
function reasonFields(raw: unknown): { code?: unknown; limit?: unknown } | undefined {
  return raw !== null && typeof raw === "object" ? raw as { code?: unknown; limit?: unknown } : undefined;
}

function textOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function failureOf(reason: string | undefined, modelFailureCode: string | undefined, limit: string | undefined): FailureReason | undefined {
  const failure: FailureReason = { ...(reason ? { reason } : {}), ...(modelFailureCode ? { modelFailureCode } : {}), ...(limit ? { limit } : {}) };
  return Object.keys(failure).length ? failure : undefined;
}

function readFailureReason(event: DurableEventView, status: string): FailureReason | undefined {
  if (event.type !== `run.${status}`) return undefined;
  const payload = event.payload;
  const object = reasonFields(payload.reason);
  const reason = textOrUndefined(object ? object.code : payload.reason);
  const modelFailureCode = textOrUndefined(payload.modelFailureCode);
  const limit = textOrUndefined(object?.limit) ?? textOrUndefined(payload.limit);
  return failureOf(reason, modelFailureCode, limit);
}

interface FollowHooks {
  readonly signal: AbortSignal;
  readonly active: () => void;
  readonly observe?: (snapshot: Snapshot) => Promise<void>;
  readonly approve: (approvals: readonly ApprovalView[]) => Promise<boolean>;
}

const unobserved: FollowHooks = { signal: new AbortController().signal, active: () => undefined, approve: async () => false };

async function followedOutcome(client: RunClient, snapshot: Snapshot, cursor: string | undefined, hooks: FollowHooks) {
  const outcome = outcomeOf(snapshot);
  if (outcome?.kind === "final") {
    const { confirmedLimit, failure } = await readConfirmedLimit(client, snapshot, cursor, hooks.signal).catch(() => ({ confirmedLimit: false, failure: undefined }));
    return { ...outcome, confirmedLimit, failure };
  }
  if (outcome?.kind === "approval" && await hooks.approve(outcome.approvals)) return undefined;
  return outcome;
}

/** A successful auto-approval stays within the same follow window and leaves the run id intact. */
export async function followRun(client: RunClient, runId: string, options: FollowOptions = {}, hooks = unobserved): Promise<RunOutcome> {
  const { signal, active } = hooks;
  const pause = (ms: number) => delay(ms, undefined, { signal });
  const { pollMs = 1500, sleep = pause, now = Date.now, timeoutMs = 30 * 60_000 } = options;
  const deadline = now() + timeoutMs;
  let cursor: string | undefined;
  while (now() < deadline) {
    signal.throwIfAborted();
    const snapshot = await client.run(runId, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
    signal.throwIfAborted();
    await hooks.observe?.(snapshot);
    const outcome = await followedOutcome(client, snapshot, cursor, hooks);
    if (outcome) return outcome;
    active();
    cursor = snapshot.eventCursor;
    await sleep(pollMs);
  }
  return { kind: "timeout" };
}
