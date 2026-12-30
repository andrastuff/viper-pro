import type { PartialKind } from "./partial-label";

export interface RunDiagnosis {
  readonly runId: string;
  readonly status: string;
  readonly active: boolean;
  readonly wallMs: number;
  readonly modelCalls: number;
  readonly modelFailures: number;
  readonly measuredCalls: number;
  readonly inputTokens: number | null;
  readonly freshInputTokens: number | null;
  readonly modelMs: number;
  readonly approvalCount: number;
  readonly pendingApprovals: number;
  readonly approvalWaitMs: number;
  readonly toolAttempts: number;
  readonly toolMs: number;
  readonly dominantMeasuredPhase: "model" | "approval" | "tool" | null;
  /** Why a partial run is partial; absent on an older core. */
  readonly partialKind?: PartialKind | null;
  /** Tools of a partial run with calls that failed or have no confirmed result. */
  readonly unsettledSteps?: readonly { readonly tool: string; readonly failed: number; readonly unconfirmed: number }[];
}
