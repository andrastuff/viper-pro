import type { ApprovalView, DurableEventView, EngineClientPort } from "viper-engine";
import { messageText } from "./format.js";

const TERMINAL = new Set(["completed", "partial", "failed", "cancelled"]);
// These limits have an engine-generated continuation notice when all tool calls are answered.
const CONTINUABLE_LIMITS = new Set(["step_limit", "tool_call_limit", "model_call_limit", "token_limit", "context_input_limit",
  "repetition_limit", "correction_limit", "model_output_limit", "tool_output_limit", "total_output_limit", "tool_search_limit"]);
type RunClient = Pick<EngineClientPort, "run" | "events">;

export type RunOutcome =
  | { readonly kind: "final"; readonly status: string; readonly text: string; readonly confirmedLimit: boolean }
  | { readonly kind: "approval"; readonly approvals: readonly ApprovalView[] }
  | { readonly kind: "input"; readonly question: string }
  | { readonly kind: "timeout" };

export interface FollowOptions {
  readonly pollMs?: number;
  readonly timeoutMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

type Snapshot = Awaited<ReturnType<EngineClientPort["run"]>>;

/** What a snapshot means for the chat, or undefined while the run is still working. */
export function outcomeOf(snapshot: Snapshot): RunOutcome | undefined {
  const approvals = snapshot.pendingApprovals ?? [];
  if (snapshot.status === "waiting_for_approval" && approvals.length) return { kind: "approval", approvals };
  if (snapshot.status === "waiting_for_input") return { kind: "input", question: snapshot.inputQuestion ?? "Viper membutuhkan masukan Anda." };
  if (TERMINAL.has(snapshot.status)) return { kind: "final", status: snapshot.status, text: messageText(snapshot.finalMessage?.content), confirmedLimit: false };
  return undefined;
}

function continuableLimit(event: DurableEventView, status: string): boolean {
  if (event.type !== `run.${status}` || typeof event.payload.finalMessageId !== "string") return false;
  const reason = event.payload.reason;
  return reason !== null && typeof reason === "object" && "code" in reason && reason.code === "BUDGET_EXCEEDED"
    && "limit" in reason && typeof reason.limit === "string" && CONTINUABLE_LIMITS.has(reason.limit);
}

async function readConfirmedLimit(client: RunClient, snapshot: Snapshot, cursor?: string): Promise<boolean> {
  if (snapshot.status !== "partial" && snapshot.status !== "failed") return false;
  if (snapshot.cancelRequestedAt !== undefined) return false;
  const signal = AbortSignal.timeout(5_000);
  // Resume from the previous poll when available. A run that ended before the first poll can be replayed from its start.
  for await (const { event } of client.events(snapshot.runId, { signal, ...(cursor ? { cursor } : {}) })) {
    if (event.sequence >= snapshot.lastEventSequence) {
      return event.sequence === snapshot.lastEventSequence && continuableLimit(event, snapshot.status);
    }
  }
  return false;
}

/** Polls the run snapshot until it ends, needs an approval or input, or the timeout passes. */
export async function followRun(client: RunClient, runId: string, options: FollowOptions = {}): Promise<RunOutcome> {
  const { pollMs = 1500, sleep = wait, now = Date.now, timeoutMs = 30 * 60_000 } = options;
  const deadline = now() + timeoutMs;
  let cursor: string | undefined;
  while (now() < deadline) {
    const snapshot = await client.run(runId);
    const outcome = outcomeOf(snapshot);
    if (outcome?.kind === "final") {
      const confirmedLimit = await readConfirmedLimit(client, snapshot, cursor).catch(() => false);
      return { ...outcome, confirmedLimit };
    }
    if (outcome) return outcome;
    cursor = snapshot.eventCursor;
    await sleep(pollMs);
  }
  return { kind: "timeout" };
}
