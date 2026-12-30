import type { EventSourceMessage } from "eventsource-parser/stream";
import type { ContentBlock } from "viper-engine";
import { messageText } from "./format.js";

/** Durable run facts Telegram shows while a run works. Replays after a reconnect repeat sequences already seen. */
export type LiveRunEvent =
  | { readonly type: "step.started"; readonly sequence: number; readonly index: number }
  | { readonly type: "tool.started"; readonly sequence: number; readonly toolCallId: string; readonly name: string }
  | { readonly type: "tool.finished"; readonly sequence: number; readonly toolCallId: string; readonly ok: boolean }
  | { readonly type: "assistant"; readonly sequence: number; readonly text: string; readonly toolCalls: readonly LiveToolCall[] };
export interface LiveToolCall { readonly name: string; readonly arguments: Record<string, unknown> }

const FEED_EVENTS = new Set(["step.started", "tool.started", "tool.completed", "tool.failed", "message.completed"]);
const MAX_FRAME = 512_000;

interface RawEvent {
  readonly runId?: unknown; readonly type?: unknown; readonly sequence?: unknown; readonly toolCallId?: unknown;
  readonly payload?: Record<string, unknown> | null;
}

export function parseLiveEvent(frame: EventSourceMessage, runId: string): LiveRunEvent | undefined {
  const raw = feedFrame(frame);
  if (raw?.runId !== runId || raw.type !== frame.event) return undefined;
  const sequence = raw.sequence;
  if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 1) return undefined;
  return toLiveEvent(raw, frame.event!, sequence);
}

function feedFrame(frame: EventSourceMessage): RawEvent | null | undefined {
  if (!frame.id || !frame.event || !FEED_EVENTS.has(frame.event) || frame.data.length > MAX_FRAME) return undefined;
  try { return JSON.parse(frame.data) as RawEvent | null; } catch { return undefined; }
}

function toLiveEvent(raw: RawEvent, type: string, sequence: number): LiveRunEvent | undefined {
  const payload = raw.payload && typeof raw.payload === "object" ? raw.payload : {};
  if (type === "message.completed") return assistantEvent(payload.message, sequence);
  if (type === "step.started") return stepEvent(payload.index, sequence);
  if (typeof raw.toolCallId !== "string") return undefined;
  const toolCallId = raw.toolCallId;
  if (type !== "tool.started") return { type: "tool.finished", sequence, toolCallId, ok: type === "tool.completed" };
  const tool = payload.tool as { name?: unknown } | undefined;
  return typeof tool?.name === "string" ? { type: "tool.started", sequence, toolCallId, name: tool.name } : undefined;
}

/** One model call: `index` is the 1-based step number the engine reports (same number the web UI shows). */
function stepEvent(index: unknown, sequence: number): LiveRunEvent | undefined {
  return typeof index === "number" && Number.isSafeInteger(index) && index >= 1
    ? { type: "step.started", sequence, index } : undefined;
}

function assistantEvent(raw: unknown, sequence: number): LiveRunEvent | undefined {
  const message = raw as { role?: unknown; content?: unknown; toolCalls?: unknown } | null | undefined;
  if (message?.role !== "assistant") return undefined;
  const content = Array.isArray(message.content) ? message.content as ContentBlock[] : [];
  const toolCalls = Array.isArray(message.toolCalls) ? message.toolCalls.flatMap(toolCall) : [];
  return { type: "assistant", sequence, text: messageText(content), toolCalls };
}

function toolCall(raw: unknown): LiveToolCall[] {
  const call = raw as { name?: unknown; arguments?: unknown } | null;
  if (typeof call?.name !== "string") return [];
  const args = call.arguments && typeof call.arguments === "object" && !Array.isArray(call.arguments) ? call.arguments : {};
  return [{ name: call.name, arguments: args as Record<string, unknown> }];
}

/** The plan the model last recorded with progress_update (same source as the checklist in the web UI). */
export interface LivePlan {
  readonly goal: string;
  readonly status: "planned" | "working" | "blocked" | "done";
  readonly completed: readonly string[];
  readonly next: readonly string[];
  readonly blockers: readonly string[];
}

export function planFrom(calls: readonly LiveToolCall[]): LivePlan | undefined {
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index]!;
    if (!call.name.toLowerCase().includes("progress_update")) continue;
    const plan = planBody(call.arguments);
    if (plan) return plan;
  }
  return undefined;
}

function planBody(args: Record<string, unknown>): LivePlan | undefined {
  const body = (args.progress && typeof args.progress === "object" ? args.progress : args) as Record<string, unknown>;
  const goal = typeof body.goal === "string" ? clean(body.goal) : "";
  const completed = list(body.completed), next = list(body.next), blockers = list(body.blockers);
  if (!goal && !completed.length && !next.length) return undefined;
  const status = body.status === "done" || body.status === "blocked" || body.status === "planned" ? body.status : "working";
  return { goal, status, completed, next, blockers };
}

function list(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 40).map(item => clean(item));
}

/** One line, bounded: plan text is model output and must not break the status layout. */
export function clean(text: string, max = 140): string {
  const line = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/u, "")}…` : line;
}
