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
}
