export interface RunProgress {
  readonly runId: string;
  readonly stepId: string;
  readonly occurredAt: number;
  readonly phase: "reasoning" | "tool_call";
}

function hasStep(frame: Partial<RunProgress>): frame is Pick<RunProgress, "runId" | "stepId" | "occurredAt"> & Partial<RunProgress> {
  return typeof frame.runId === "string" && typeof frame.stepId === "string" &&
    typeof frame.occurredAt === "number" && Number.isSafeInteger(frame.occurredAt) && frame.occurredAt >= 0;
}

export function parseRunProgress(data: string): RunProgress | undefined {
  try {
    const frame = JSON.parse(data) as (Partial<RunProgress> & { schemaVersion?: unknown; type?: unknown }) | null;
    if (frame?.schemaVersion !== 1 || frame.type !== "run.progress" || !hasStep(frame) ||
        (frame.phase !== "reasoning" && frame.phase !== "tool_call")) return undefined;
    return { runId: frame.runId, stepId: frame.stepId, occurredAt: frame.occurredAt, phase: frame.phase };
  } catch { return undefined; }
}
