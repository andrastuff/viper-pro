import { toolKind } from "./tool-views";
import type { ToolActivity } from "./types";

export type PlanStatus = "planned" | "working" | "blocked" | "done";

export interface PlanData {
  readonly goal: string;
  readonly status: PlanStatus;
  readonly completed: readonly string[];
  readonly next: readonly string[];
  readonly blockers: readonly string[];
  readonly currentStep: number;
  readonly totalSteps: number;
}

interface RawProgressBody {
  readonly goal?: unknown;
  readonly status?: unknown;
  readonly completed?: unknown;
  readonly next?: unknown;
  readonly blockers?: unknown;
}

function parseStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((s) => s.trim());
}

function parseStatus(value: unknown): PlanStatus {
  if (value === "done" || value === "blocked" || value === "planned") return value;
  return "working";
}

function extractBodyFromArgs(args: Record<string, unknown> | undefined): RawProgressBody | null {
  if (!args || typeof args !== "object") return null;
  if (args.progress && typeof args.progress === "object") {
    return args.progress as RawProgressBody;
  }
  return args as RawProgressBody;
}

function calculateSteps(completedCount: number, nextCount: number, status: PlanStatus) {
  const totalSteps = completedCount + nextCount;
  if (totalSteps === 0) return { currentStep: 0, totalSteps: 0 };
  if (status === "done" || nextCount === 0) {
    return { currentStep: totalSteps, totalSteps };
  }
  const currentStep = Math.max(1, Math.min(completedCount + 1, totalSteps));
  return { currentStep, totalSteps };
}

/**
 * Extracts structured plan data from tool activities (latest progress_update call wins).
 */
export function extractPlan(tools: readonly ToolActivity[]): PlanData | null {
  for (let i = tools.length - 1; i >= 0; i--) {
    const tool = tools[i];
    const kind = toolKind(tool.name);
    const isProgress = kind === "progress" || tool.name.toLowerCase().includes("progress_update");
    if (!isProgress) continue;

    const body = extractBodyFromArgs(tool.arguments);
    if (!body) continue;

    const goal = typeof body.goal === "string" ? body.goal.trim() : "";
    const completed = parseStringList(body.completed);
    const next = parseStringList(body.next);
    const blockers = parseStringList(body.blockers);
    const status = parseStatus(body.status);

    if (!goal && completed.length === 0 && next.length === 0) continue;

    const { currentStep, totalSteps } = calculateSteps(completed.length, next.length, status);

    return {
      goal,
      status,
      completed,
      next,
      blockers,
      currentStep,
      totalSteps,
    };
  }
  return null;
}
