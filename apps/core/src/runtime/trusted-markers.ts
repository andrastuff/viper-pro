import type { Message } from "viper-engine";

/**
 * Viper adds trusted notes to the model's view of the history: the run context (`<viper_run_context>` blocks, see
 * run-context-placement.ts) and tool advice (`[Viper]` notes, see dynamic-guidance.ts). Both can sit next to tool
 * output, which is untrusted (a read file, a fetched page). A tool result that contains the same markers could pose as
 * Viper itself, so before the real notes are added every marker inside tool output is defused. The rewrite is
 * deterministic (same input, same bytes) so cached prompt prefixes stay stable.
 */
const FORGED_TAG = /<(\/?)viper_run_context\b/gi;
const FORGED_NOTE = /^(\s*)\[Viper\]/gim;

export function defuseMarkers(text: string): string {
  return text.replace(FORGED_TAG, "<$1viper_run_context_quoted").replace(FORGED_NOTE, "$1[quoted Viper]");
}

function defuseValue(value: unknown): unknown {
  if (typeof value === "string") return defuseMarkers(value);
  if (Array.isArray(value)) return value.map(defuseValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, defuseValue(item)]));
  return value;
}

/** Tool results with their text and json content defused; every other message (and an unchanged result) is kept as is. */
export function defuseToolOutput(messages: readonly Message[]): readonly Message[] {
  return messages.map(message => {
    if (message.role !== "tool") return message;
    const content = message.content.map(block => {
      if (block.type === "text") return defuseMarkers(block.text) === block.text ? block : { ...block, text: defuseMarkers(block.text) };
      if (block.type === "json") return { ...block, data: defuseValue(block.data) };
      return block;
    });
    return { ...message, content } as Message;
  });
}
