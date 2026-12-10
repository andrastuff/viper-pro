import { isViperApiError } from "@/lib/viper/client";
import type { ApprovalView, RunSnapshot } from "@/lib/viper/types";

/** Engine refusals meaning "this approval is not open any more" (viper-engine contracts/api/failure.ts). */
const STALE_DECISION = new Set(["APPROVAL_EXPIRED", "APPROVAL_MISMATCH", "REVISION_CONFLICT", "NOT_FOUND", "INVALID_STATE"]);

/** The server refused a decision because the approval was already used, expired or superseded: not a failed run. */
/** Events that prove a tool call's approval was decided (it ran, finished or failed, a refusal included). */
export const TOOL_OUTCOME = /^tool\.(started|completed|failed)$/;

export const isStaleDecision =(error: unknown) => isViperApiError(error) && STALE_DECISION.has(error.code);

/**
 * Approvals waiting on the user, oldest first; `current` is the one on screen.
 *
 * The run snapshot is the source of truth and replaces the queue instead of extending it. It also lists approvals that
 * were just accepted but not yet consumed (status "accepted"), and one fetched a moment before a decision still shows
 * that approval as pending. Merging those back once put an answered approval in front of the new one, with an expired
 * countdown and a decision the server refuses, so the real request (a restart) could never be approved.
 */
export class ApprovalQueue {
  private pending: ApprovalView[] = [];
  /** Answered from this browser: a lagging snapshot or a replayed event must never show them again. */
  private readonly answered = new Set<string>();
  current: ApprovalView | null = null;

  /** An approval the server asks for; returns the one to show (the oldest open), or null when it is not open. */
  offer(view: ApprovalView): ApprovalView | null {
    if (!this.open(view)) return null;
    if (!this.pending.some((item) => item.approvalId === view.approvalId)) this.pending.push(view);
    this.current = this.pending[0] ?? view;
    return this.current;
  }

  /** The shown approval is being answered: returns it and the next one to show. */
  take(): { readonly decided: ApprovalView; readonly next: ApprovalView | null } | null {
    const decided = this.current;
    if (decided === null) return null;
    this.current = null;
    this.answered.add(decided.approvalId);
    this.pending = this.pending.filter((item) => item.approvalId !== decided.approvalId);
    return { decided, next: this.pending[0] ?? null };
  }

  /** Replaces the queue from a run snapshot; returns the approval to show, if the run waits for one. */
  sync(snapshot: RunSnapshot): ApprovalView | null {
    const waiting = snapshot.status === "waiting_for_approval";
    const next = waiting ? (snapshot.pendingApprovals ?? []).filter((item) => this.open(item)) : [];
    const remaining = new Set(next.map(item => item.approvalId));
    for (const item of this.pending) if (!remaining.has(item.approvalId)) this.answered.add(item.approvalId);
    this.pending = next;
    if (!sameApproval(next[0], this.current)) this.current = null;
    return this.pending[0] ?? null;
  }

  /**
   * The tool call started, finished or was refused, so its approval was decided. Needed because the engine has no
   * "approval decided" event: replaying a run after a page reload brings back every approval.required, already used
   * ones included, which showed a card whose buttons the server refused. Returns undefined when nothing changed, else
   * the approval to show next (null = none left).
   */
  settle(toolCallId: string): ApprovalView | null | undefined {
    const decided = this.pending.filter((item) => item.proposal.toolCallId === toolCallId);
    if (decided.length === 0) return undefined;
    for (const item of decided) this.answered.add(item.approvalId);
    this.pending = this.pending.filter((item) => item.proposal.toolCallId !== toolCallId);
    if (this.current?.proposal.toolCallId === toolCallId) this.current = null;
    return this.pending[0] ?? null;
  }

  /** Run over: nothing waits any more. */
  reset(): void { this.pending = []; this.current = null; }

  /** Another conversation: forget everything, including what was answered. */
  clear(): void { this.reset(); this.answered.clear(); }

  private open(view: ApprovalView): boolean {
    return (view.status ?? "pending") === "pending" && !this.answered.has(view.approvalId);
  }
}

function sameApproval(first: ApprovalView | undefined, second: ApprovalView | null): boolean {
  return first?.approvalId === second?.approvalId && first?.revision === second?.revision;
}
