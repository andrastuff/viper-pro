import { partialKindOfEvent, type PartialKind } from "@/lib/chat/partial-label";
import type { DurableEvent } from "@/lib/viper/types";

export interface AgentActivity {
  readonly status: string;
  readonly sequence: number;
  readonly updatedAt?: number;
  readonly startedAt?: number;
  readonly toolCount?: number;
  readonly history: readonly { id: string; kind: string; tool?: string; toolCallId?: string; at?: number; partialKind?: PartialKind }[];
}
export const emptyActivity = (): AgentActivity => ({ status: "", sequence: -1, history: [] });
export const terminalAgent = (status: string) => ["completed", "partial", "failed", "cancelled"].includes(status);
const statuses: Record<string, string> = {
  "run.queued": "queued", "run.started": "running", "step.started": "running",
  "tool.started": "running", "approval.required": "waiting_for_approval",
  "run.input_required": "waiting_for_input", "run.completed": "completed",
  "run.partial": "partial", "run.failed": "failed", "run.cancelled": "cancelled",
};
const visible = new Set([...Object.keys(statuses), "tool.completed", "tool.failed"]);

function eventToolName(payload: Readonly<Record<string, unknown>>): string | undefined {
  const tool = payload.tool;
  if (!tool || typeof tool !== "object" || !("name" in tool)) return undefined;
  return typeof tool.name === "string" ? tool.name.slice(0, 160) : undefined;
}

function nextToolCount(current: number | undefined, type: string): number | undefined {
  return type === "tool.started" ? (current ?? 0) + 1 : current;
}

function eventToolCallId(toolCallId: unknown): string | undefined {
  return typeof toolCallId === "string" && toolCallId !== "" ? toolCallId.slice(0, 160) : undefined;
}

function historyItem(event: DurableEvent): AgentActivity["history"][number] {
  const toolCallId = eventToolCallId(event.toolCallId);
  const partialKind = event.type === "run.partial" ? partialKindOfEvent(event.payload) : undefined;
  return {
    id: event.eventId,
    kind: event.type,
    tool: eventToolName(event.payload),
    ...(toolCallId ? { toolCallId } : {}),
    ...(partialKind ? { partialKind } : {}),
    at: event.occurredAt,
  };
}

/** Keep only observed lifecycle/tool metadata, never arguments, outputs or model reasoning. */
export function applyAgentEvent(current: AgentActivity, event: DurableEvent): AgentActivity {
  if (event.sequence <= current.sequence) return current;
  const next = { ...current, sequence: event.sequence };
  if (!visible.has(event.type)) return next;
  const toolCount = nextToolCount(current.toolCount, event.type);
  const startedAt = current.startedAt ?? event.occurredAt;
  return {
    ...next,
    status: statuses[event.type] ?? current.status,
    ...(startedAt !== undefined ? { startedAt } : {}),
    updatedAt: event.occurredAt ?? current.updatedAt,
    ...(toolCount !== undefined ? { toolCount } : {}),
    history: [...current.history, historyItem(event)].slice(-20),
  };
}
