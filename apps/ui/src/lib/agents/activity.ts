import type { DurableEvent } from "@/lib/viper/types";

export interface AgentActivity {
  readonly status: string;
  readonly sequence: number;
  readonly updatedAt?: number;
  readonly history: readonly { id: string; kind: string; tool?: string; at?: number }[];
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

/** Keep only observed lifecycle/tool metadata, never arguments, outputs or model reasoning. */
export function applyAgentEvent(current: AgentActivity, event: DurableEvent): AgentActivity {
  if (event.sequence <= current.sequence) return current;
  const next = { ...current, sequence: event.sequence };
  if (!visible.has(event.type)) return next;
  const tool = event.payload.tool;
  const name = tool && typeof tool === "object" && "name" in tool && typeof tool.name === "string" ? tool.name.slice(0, 160) : undefined;
  const item = { id: event.eventId, kind: event.type, tool: name, at: event.occurredAt };
  return { ...next, status: statuses[event.type] ?? current.status, updatedAt: event.occurredAt ?? current.updatedAt,
    history: [...current.history, item].slice(-20) };
}
