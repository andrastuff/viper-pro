import type { AssistantMessage, Message, ToolResultMessage } from "viper-engine";

export const DEFAULT_COMPACTION_THRESHOLD = 0.75;

export interface CompactionTriggerInput {
  readonly estimatedTokens: number;
  readonly contextWindow: number;
  readonly thresholdRatio?: number;
}

export interface CompactionSummaryResult {
  readonly compacted: boolean;
  readonly summaryNote?: string;
  readonly droppedCount: number;
  readonly modifiedFiles: readonly string[];
  readonly messages: readonly Message[];
}

/** Returns true when estimated prompt tokens reach or exceed 75% of the model's context window. */
export function shouldCompactPreTurn(input: CompactionTriggerInput): boolean {
  if (input.contextWindow <= 0) return false;
  const ratio = input.thresholdRatio ?? DEFAULT_COMPACTION_THRESHOLD;
  return input.estimatedTokens / input.contextWindow >= ratio;
}

function extractEditedFiles(messages: readonly Message[]): string[] {
  const files = new Set<string>();
  for (const msg of messages) {
    if (msg.role !== "assistant") continue;
    for (const call of (msg as AssistantMessage).toolCalls ?? []) {
      if (call.name === "os_file_write" || call.name === "os_file_edit") {
        const p = typeof call.arguments?.path === "string" ? call.arguments.path.trim() : "";
        if (p) files.add(p);
      }
    }
  }
  return [...files];
}

/** Splits off the leading system messages (instructions, run context): they are never collapsed, or the agent loses its rules. */
function splitSystem(messages: readonly Message[]) {
  let count = 0;
  while (count < messages.length && messages[count]!.role === "system") count++;
  return { system: messages.slice(0, count), history: messages.slice(count) };
}

/** Where the kept tail starts: never at a tool result, since without its assistant call the provider rejects the request. */
function tailStart(history: readonly Message[], keepRecent: number) {
  let cut = history.length - keepRecent;
  while (cut > 0 && cut < history.length && history[cut]!.role === "tool") cut--;
  return cut;
}

function summaryOf(head: readonly Message[], history: readonly Message[], originalIntent?: string) {
  const firstUser = history.find((m) => m.role === "user");
  const intentText = originalIntent
    ?? (firstUser?.content.find((b) => b.type === "text") as { text?: string } | undefined)?.text
    ?? "(initial request)";
  const modifiedFiles = extractEditedFiles(head);
  const toolFailures = head.filter((m) => m.role === "tool" && (m as ToolResultMessage).outcome === "error").length;
  const summaryNote = [
    `[PRE-TURN COMPACTION SUMMARY — ${head.length} older messages collapsed]`,
    `Original Intent: ${intentText.slice(0, 300)}`,
    `Modified Files: ${modifiedFiles.length ? modifiedFiles.join(", ") : "none"}`,
    `Prior Tool Errors: ${toolFailures}`,
  ].join("\n");
  return { summaryNote, modifiedFiles };
}

/**
 * Proactive Pre-Turn Compaction: collapses older intermediate tool traces while preserving the system messages,
 * the original user intent, list of modified files, and the most recent `keepRecent` messages (tool calls kept paired).
 */
export function compactConversationState(
  messages: readonly Message[],
  options?: { readonly keepRecent?: number; readonly originalIntent?: string },
): CompactionSummaryResult {
  const keepRecent = Math.max(2, options?.keepRecent ?? 6);
  const { system, history } = splitSystem(messages);
  const cut = tailStart(history, keepRecent);
  if (cut <= 1) return { compacted: false, droppedCount: 0, modifiedFiles: extractEditedFiles(messages), messages };
  const head = history.slice(0, cut);
  const { summaryNote, modifiedFiles } = summaryOf(head, history, options?.originalIntent);
  const syntheticSummary = { role: "user", content: [{ type: "text", text: summaryNote }] } as unknown as Message;
  return { compacted: true, summaryNote, droppedCount: head.length, modifiedFiles, messages: [...system, syntheticSummary, ...history.slice(cut)] };
}
