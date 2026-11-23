import type { ChatMessage } from "@/lib/chat/types";
import type { PublicMessage } from "@/lib/viper/types";
import type { MemorySuggestion } from "./types";

/** Only successful results paired to the native proposal tool produce review cards. */
export function withMemorySuggestion(message: ChatMessage, result: PublicMessage): ChatMessage {
  if (result.role !== "tool" || result.outcome !== "success") return message;
  if (!message.tools.some(tool => tool.id === result.toolCallId && tool.memoryProposal === true)) return message;
  const found = result.content.flatMap(block => {
    if (block.type !== "json") return [];
    const suggestion = parseSuggestion(result.id, block.data);
    return suggestion ? [suggestion] : [];
  });
  const items = [...(message.memorySuggestions ?? [])];
  for (const candidate of found) if (!items.some(item => item.id === candidate.id)) items.push(candidate);
  return { ...message, memorySuggestions: items };
}
function parseSuggestion(id: string, raw: unknown): MemorySuggestion | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.kind !== "viper_memory_suggestion_v1" || value.saved !== false) return null;
  if (!bounded(value.text, 1024) || !bounded(value.reason, 512)) return null;
  return { id, text: value.text, reason: value.reason };
}
function bounded(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && new TextEncoder().encode(value).byteLength <= maximum;
}
