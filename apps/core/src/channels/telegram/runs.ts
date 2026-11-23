import type { ApprovalView, EngineClientPort } from "viper-engine";
import { messageText } from "./format.js";

const TERMINAL = new Set(["completed", "partial", "failed", "cancelled"]);

export type RunOutcome =
  | { readonly kind: "final"; readonly status: string; readonly text: string }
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
  if (TERMINAL.has(snapshot.status)) return { kind: "final", status: snapshot.status, text: messageText(snapshot.finalMessage?.content) };
  return undefined;
}

/** Polls the run snapshot until it ends, needs an approval or input, or the timeout passes. */
export async function followRun(client: Pick<EngineClientPort, "run">, runId: string, options: FollowOptions = {}): Promise<RunOutcome> {
  const { pollMs = 1500, sleep = wait, now = Date.now, timeoutMs = 30 * 60_000 } = options;
  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    const outcome = outcomeOf(await client.run(runId));
    if (outcome) return outcome;
    await sleep(pollMs);
  }
  return { kind: "timeout" };
}
