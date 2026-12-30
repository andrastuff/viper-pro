import { toolTitle } from "@/lib/chat/http-mapping";
import { partialLabel, type PartialKind } from "@/lib/chat/partial-label";
import { formatDuration } from "@/lib/chat/timeline";
import type { ToolActivity } from "@/lib/chat/types";
import type { AgentActivity } from "./activity";
import { terminalAgent } from "./activity";

export interface SubAgentRun {
  readonly id: string;
  readonly key: string;
  readonly profile: string;
  readonly initialStatus: string;
  readonly settledStatus?: string;
  readonly task?: string;
  readonly report?: string;
  readonly model?: string;
  readonly tokens?: number;
  readonly startedAt?: number;
  readonly endedAt?: number;
}

export type SubAgentStep =
  | {
      readonly kind: "tool";
      readonly id: string;
      readonly tool: string;
      readonly toolCallId?: string;
      readonly title: string;
      readonly status: "running" | "succeeded" | "failed";
      readonly startedAt?: number;
      readonly endedAt?: number;
    }
  | {
      readonly kind: "notice";
      readonly id: string;
      readonly eventType: string;
      readonly tone: "warning" | "failed" | "muted";
      readonly at?: number;
      readonly partialKind?: PartialKind;
    };

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function readAgentRecords(tool: ToolActivity): Record<string, unknown>[] {
  const data = asRecord(tool.resultData);
  if (!data) return [];
  if (tool.name === "agent_spawn") {
    const single = asRecord(data.agent);
    return single ? [single] : [];
  }
  const list = data.reports ?? data.agents ?? data.cancelled;
  return Array.isArray(list) ? list.flatMap((item) => { const rec = asRecord(item); return rec ? [rec] : []; }) : [];
}

function mergeSettlement(existing: SubAgentRun, rec: Record<string, unknown>, toolEndedAt?: number): SubAgentRun {
  const status = typeof rec.status === "string" ? rec.status : existing.settledStatus;
  return {
    ...existing,
    settledStatus: status,
    ...(typeof rec.report === "string" ? { report: rec.report } : {}),
    ...(typeof rec.model === "string" ? { model: rec.model } : {}),
    ...(typeof rec.tokens === "number" ? { tokens: rec.tokens } : {}),
    ...(status && terminalAgent(status) && toolEndedAt !== undefined ? { endedAt: existing.endedAt ?? toolEndedAt } : {}),
  };
}

function optionalUsage(rec: Record<string, unknown>): Pick<SubAgentRun, "model" | "tokens"> {
  return {
    ...(typeof rec.model === "string" ? { model: rec.model } : {}),
    ...(typeof rec.tokens === "number" ? { tokens: rec.tokens } : {}),
  };
}

function toSpawnedRun(rec: Record<string, unknown>, tool: ToolActivity): SubAgentRun | null {
  if (typeof rec.id !== "string") return null;
  const task = typeof tool.arguments?.task === "string" ? tool.arguments.task : undefined;
  const startedAt = tool.startedAt ?? tool.endedAt;
  return {
    id: rec.id,
    key: String(rec.key ?? ""),
    profile: String(rec.profile ?? ""),
    initialStatus: String(rec.status ?? "queued"),
    ...optionalUsage(rec),
    ...(task ? { task } : {}),
    ...(startedAt !== undefined ? { startedAt } : {}),
  };
}

function recordSpawnTool(order: string[], byId: Map<string, SubAgentRun>, tool: ToolActivity): void {
  for (const rec of readAgentRecords(tool)) {
    const run = toSpawnedRun(rec, tool);
    if (!run) continue;
    if (!byId.has(run.id)) order.push(run.id);
    byId.set(run.id, run);
  }
}

function recordSettlementTool(byId: Map<string, SubAgentRun>, tool: ToolActivity): void {
  for (const rec of readAgentRecords(tool)) {
    if (typeof rec.id !== "string") continue;
    const current = byId.get(rec.id);
    if (current) byId.set(rec.id, mergeSettlement(current, rec, tool.endedAt));
  }
}

/** Collects spawned sub-agents in spawn order and merges settled status/report/usage from wait/status/cancel tools. */
export function collectSubAgentRuns(tools: readonly ToolActivity[]): SubAgentRun[] {
  const order: string[] = [];
  const byId = new Map<string, SubAgentRun>();
  for (const tool of tools) {
    if (tool.name === "agent_spawn") recordSpawnTool(order, byId, tool);
    else recordSettlementTool(byId, tool);
  }
  return order.flatMap((id) => { const item = byId.get(id); return item ? [item] : []; });
}

const NOTICE_TONE: Readonly<Record<string, "warning" | "failed" | "muted">> = {
  "approval.required": "warning",
  "run.input_required": "warning",
  "run.failed": "failed",
  "run.cancelled": "muted",
  "run.partial": "warning",
};

function matchesRunningStep(step: SubAgentStep, item: AgentActivity["history"][number]): step is Extract<SubAgentStep, { kind: "tool" }> {
  if (step.kind !== "tool" || step.status !== "running") return false;
  if (item.toolCallId && step.toolCallId) return step.toolCallId === item.toolCallId;
  return Boolean(item.tool && step.tool === item.tool);
}

function closeRunningToolStep(steps: SubAgentStep[], item: AgentActivity["history"][number], status: "succeeded" | "failed"): boolean {
  if (!item.toolCallId && !item.tool) return false;
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i]!;
    if (matchesRunningStep(step, item)) {
      steps[i] = { ...step, status, endedAt: item.at };
      return true;
    }
  }
  return false;
}

function finalizeOpenSteps(steps: SubAgentStep[], outcome: "succeeded" | "failed"): void {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    if (step.kind === "tool" && step.status === "running") steps[i] = { ...step, status: outcome };
  }
}

function handleToolEnd(steps: SubAgentStep[], item: AgentActivity["history"][number]): void {
  const outcome = item.kind === "tool.failed" ? "failed" : "succeeded";
  if (closeRunningToolStep(steps, item, outcome) || !item.tool) return;
  steps.push({
    kind: "tool",
    id: item.id,
    tool: item.tool,
    ...(item.toolCallId ? { toolCallId: item.toolCallId } : {}),
    title: toolTitle(item.tool),
    status: outcome,
    endedAt: item.at,
  });
}

function startToolStep(item: AgentActivity["history"][number]): SubAgentStep {
  return {
    kind: "tool",
    id: item.id,
    tool: item.tool!,
    ...(item.toolCallId ? { toolCallId: item.toolCallId } : {}),
    title: toolTitle(item.tool!),
    status: "running",
    startedAt: item.at,
  };
}

function finalizeRunKind(steps: SubAgentStep[], kind: string): void {
  if (kind === "run.completed" || kind === "run.partial") finalizeOpenSteps(steps, "succeeded");
  if (kind === "run.failed" || kind === "run.cancelled") finalizeOpenSteps(steps, "failed");
}

/** Pairs tool start/end events into main-agent-like steps and preserves blocking/terminal milestones without noisy chatter. */
export function buildSubAgentSteps(history: AgentActivity["history"]): SubAgentStep[] {
  const steps: SubAgentStep[] = [];
  for (const item of history) {
    if (item.kind === "tool.started" && item.tool) {
      steps.push(startToolStep(item));
      continue;
    }
    if (item.kind === "tool.completed" || item.kind === "tool.failed") {
      handleToolEnd(steps, item);
      continue;
    }
    finalizeRunKind(steps, item.kind);
    const tone = NOTICE_TONE[item.kind];
    if (tone) steps.push({ kind: "notice", id: item.id, eventType: item.kind, tone, at: item.at,
      ...(item.partialKind ? { partialKind: item.partialKind } : {}) });
  }
  return steps;
}

function resolveEndTime(run: SubAgentRun, activity: AgentActivity | undefined, terminal: boolean, live: boolean, now: number): number | undefined {
  if (live && !terminal) return now;
  if (run.endedAt !== undefined) return run.endedAt;
  return terminal ? activity?.updatedAt : undefined;
}

/** Computes elapsed formatted duration for a sub-agent from spawn/history timestamps. */
export function subAgentElapsed(run: SubAgentRun, activity: AgentActivity | undefined, status: string, live: boolean, now: number): string | null {
  const start = run.startedAt ?? activity?.startedAt ?? activity?.history[0]?.at;
  if (start === undefined) return null;
  const end = resolveEndTime(run, activity, terminalAgent(status), live, now);
  return end === undefined ? null : formatDuration(Math.max(0, end - start));
}

const NOTICE_ID: Readonly<Record<string, string>> = {
  "approval.required": "Menunggu persetujuan",
  "run.input_required": "Menunggu input",
  "run.failed": "Sub-agent gagal",
  "run.cancelled": "Sub-agent dibatalkan",
  "run.partial": "Selesai sebagian",
};
const NOTICE_EN: Readonly<Record<string, string>> = {
  "approval.required": "Waiting for approval",
  "run.input_required": "Waiting for input",
  "run.failed": "Sub-agent failed",
  "run.cancelled": "Sub-agent cancelled",
  "run.partial": "Completed partially",
};

/** Localized notice label for a milestone step on a sub-agent rail. */
export function subAgentNoticeLabel(eventType: string, locale: string, partialKind?: PartialKind): string {
  if (partialKind) return partialLabel(partialKind, locale);
  const labels = locale === "en" ? NOTICE_EN : NOTICE_ID;
  return labels[eventType] ?? eventType;
}

/** Phase key matching `ActivityTimeline`'s live status phrasing from the sub-agent's last tool. */
export function subAgentPhaseKey(steps: readonly SubAgentStep[]): "thinking" | "analyzing" | "reviewing" | "evaluating" {
  const lastTool = steps.findLast((step) => step.kind === "tool")?.tool;
  if (!lastTool) return "thinking";
  if (/^(os_file_read|os_grep|os_glob|os_directory_list|search_web|read_page|skill_read)/.test(lastTool)) return "analyzing";
  if (/^(os_file_write|os_file_edit)/.test(lastTool)) return "reviewing";
  if (/^(os_shell_exec|python_execute|sandbox_exec|os_git_)/.test(lastTool)) return "evaluating";
  return "thinking";
}
