import type { ContentBlock } from "@/lib/viper/types";
import type { ChatMessage, RunActivity, TimelineEntry, ToolActivity } from "./types";

const DEFERRED_ERROR_PATTERN = /not executed while another call in this step awaits approval|runtime limit prevents further dispatch|run cancelled before this call was executed/i;

/** True when the engine deliberately skipped a sibling tool call (e.g. awaiting approval on another call) rather than a real failure. */
export function isDeferredTool(tool: Pick<ToolActivity, "status" | "result" | "resultData">): boolean {
  if (tool.status !== "failed") return false;
  const dataErr = tool.resultData && typeof tool.resultData === "object" && !Array.isArray(tool.resultData)
    ? (tool.resultData as Readonly<Record<string, unknown>>).error
    : undefined;
  const text = typeof dataErr === "string" ? dataErr : tool.result;
  return typeof text === "string" && DEFERRED_ERROR_PATTERN.test(text);
}

/** Bound for a tool result kept for the detail view (the model already got the full result). */
export const RESULT_LIMIT = 4000;
/** Bounded size for structured tool result data (drop if serialized > 64 KB). */
export const RESULT_DATA_LIMIT = 65536;

/** Still working when streaming or when the run clock has not stopped. */
export function isLive(message: ChatMessage): boolean {
  return message.streaming || (message.activity !== undefined && message.activity.endedAt === undefined);
}

/** Ordered steps of an answer; older data without a timeline shows its tools in order. */
export function timelineOf(message: ChatMessage): readonly TimelineEntry[] {
  return message.timeline ?? message.tools.map((tool) => ({ kind: "tool" as const, id: tool.id }));
}

function withEntry(message: ChatMessage, entry: TimelineEntry): ChatMessage {
  const timeline = timelineOf(message);
  if (timeline.some((item) => item.kind === entry.kind && item.id === entry.id)) return message;
  return { ...message, timeline: [...timeline, entry] };
}

/** Narration the model wrote next to its tool calls (not the final answer). */
export function withNote(message: ChatMessage, id: string, text: string): ChatMessage {
  const value = text.trim();
  return value === "" ? message : withEntry(message, { kind: "note", id, text: value });
}

/** Adds tools (or fills in fields such as arguments on known ones) and places them on the timeline. */
export function withTools(message: ChatMessage, tools: readonly ToolActivity[]): ChatMessage {
  let next = message;
  for (const tool of tools) {
    const known = next.tools.some((item) => item.id === tool.id);
    const merged = known
      ? next.tools.map((item) => (item.id === tool.id ? { ...tool, ...item, arguments: item.arguments ?? tool.arguments } : item))
      : [...next.tools, tool];
    next = withEntry({ ...next, tools: merged }, { kind: "tool", id: tool.id });
  }
  return next;
}

export function hasTool(message: ChatMessage, toolId: string): boolean {
  return message.tools.some((tool) => tool.id === toolId);
}

export function patchTool(message: ChatMessage, toolId: string, patch: Partial<ToolActivity>): ChatMessage {
  if (!hasTool(message, toolId)) return message;
  return { ...message, tools: message.tools.map((tool) => (tool.id === toolId ? { ...tool, ...patch } : tool)) };
}

/** Run clock: created on first use, `startedAt` only moves earlier (engine replay after a reload). */
export function withActivity(message: ChatMessage, patch: Partial<RunActivity>, at = Date.now()): ChatMessage {
  const current: RunActivity = message.activity ?? { startedAt: patch.startedAt ?? at, steps: 0 };
  const startedAt = patch.startedAt === undefined ? current.startedAt : Math.min(current.startedAt, patch.startedAt);
  return { ...message, activity: { ...current, ...patch, startedAt } };
}

/** Closes the clock once (the first terminal time wins) and stops "thinking". */
export function withActivityEnd(message: ChatMessage, at = Date.now()): ChatMessage {
  if (message.activity === undefined) return message;
  return { ...message, activity: { ...message.activity, endedAt: message.activity.endedAt ?? at, thinking: false, modelPhase: null } };
}

/** Text and JSON blocks of a tool result as readable text, bounded. */
export function toolResultText(content: readonly ContentBlock[]): string {
  const parts = content.flatMap((block) => {
    if (block.type === "text") return [block.text];
    if (block.type === "json") return [JSON.stringify(block.data, null, 2)];
    return [];
  });
  const text = parts.join("\n").trim();
  return text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}\n…` : text;
}

/** First JSON block of a tool result message, bounded (drop if serialized > 64 KB). */
export function toolResultData(content: readonly ContentBlock[]): unknown | undefined {
  const block = content.find((item): item is { type: "json"; data: unknown } => item.type === "json");
  if (!block || block.data === undefined || block.data === null) return undefined;
  try {
    const raw = JSON.stringify(block.data);
    if (new TextEncoder().encode(raw).length > RESULT_DATA_LIMIT) return undefined;
    return block.data;
  } catch {
    return undefined;
  }
}

function patternHint(args: Readonly<Record<string, unknown>>, limit: number): string | null {
  if (typeof args.pattern !== "string" || args.pattern === "") return null;
  const pat = args.pattern.trim();
  const pathStr = typeof args.path === "string" && args.path !== "" && args.path !== "." ? args.path.trim() : null;
  const combined = pathStr ? `"${pat}" in ${pathStr}` : `"${pat}"`;
  return combined.length > limit ? `${combined.slice(0, limit - 1)}…` : combined;
}

/** One-line hint of what a tool works on (path, command, query…), for the collapsed row. */
export function argumentHint(args: Readonly<Record<string, unknown>> | undefined, limit = 72): string {
  if (!args) return "";
  const patHint = patternHint(args, limit);
  if (patHint) return patHint;
  const preferred = [
    "command", "query", "path", "file", "checkpoint", "label",
    "project", "task", "name", "url", "code", "action", "target",
  ];
  const key = preferred.find((name) => typeof args[name] === "string" && args[name] !== "")
    ?? Object.keys(args).find((name) => typeof args[name] === "string" && args[name] !== "");
  if (key === undefined) return "";
  const value = String(args[key]).replace(/\s+/g, " ").trim();
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

/** "850 ms", "12 s", "1m 05s", "1j 02m". */
export function formatDuration(ms: number): string {
  const value = Math.max(0, ms);
  if (value < 1000) return `${Math.round(value)} ms`;
  const seconds = Math.floor(value / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}j ${String(minutes % 60).padStart(2, "0")}m`;
}

/**
 * History up to the active run's prompt: the run's own steps (and steering turns) are replayed from its events.
 * Without the prompt id (older engine) the last user message is the best guess.
 */
export function beforeActiveTurn<T extends { readonly id: string; readonly role: string }>(messages: readonly T[], promptId?: string): T[] {
  const prompt = promptId === undefined ? -1 : messages.findIndex((message) => message.id === promptId);
  const end = prompt >= 0 ? prompt : messages.map((message) => message.role).lastIndexOf("user");
  return messages.slice(0, end + 1);
}

/** A message worth keeping after a run: user text, an answer, or a recorded process. */
export function hasContent(message: ChatMessage): boolean {
  return message.role === "user" || message.text !== "" || message.tools.length > 0 || (message.timeline?.length ?? 0) > 0;
}
