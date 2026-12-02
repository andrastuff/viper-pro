import { createHash } from "node:crypto";
import type { Message, ToolResultMessage } from "viper-engine";
import { normalizedPath, type ToolStepRecord } from "./thrashing-guard.js";

/**
 * Repeated observations. Measured on a real run (2026-11-29, 316 file reads, 0 edits): 300 of the 316 reads returned text
 * already in the conversation (same file, same sha256), 16 distinct files in all. Resending every copy cost ~434k tokens
 * per call; one copy per file is ~24k and loses nothing.
 *
 * A repeat is replaced by a one-line pointer to the FIRST copy. Two properties matter:
 * - Cache-safe: the first copy and everything before a result never change, and a result's pointer depends only on the
 *   history before it, so the provider's prompt-cache prefix stays valid (replacing the OLD copy would rewrite it).
 * - Lossless: it applies only to read-only tools whose result text is byte-identical to an earlier one.
 *
 * A pointer is anchored only to a full copy in the same projected request.
 */
const DEDUPE_TOOLS = new Set([
  "os_file_read", "os_grep", "os_directory_list", "os_code_outline", "os_repo_map", "os_code_navigate", "os_git_status", "os_git_diff",
]);
const MIN_CHARS = 400;
// Retain original evidence for local loop detection while the projected message is alive.
const repeatedOriginals = new WeakMap<Message, ToolResultMessage>();

export function originalObservation(message: ToolResultMessage): ToolResultMessage {
  return repeatedOriginals.get(message) ?? message;
}

export function hasProjectedObservations(messages: readonly Message[]): boolean {
  return messages.some(message => repeatedOriginals.has(message));
}

export function isCompactedToolText(text: string): boolean {
  return /^\[Tool output compacted \(\d+ bytes omitted\)\](?:\r?\n|$)/.test(text);
}

const baseName = (name: string) => name.startsWith("os__") ? name.slice(4) : name;

/** On by default; VIPER_DEDUPE_OBSERVATIONS=off restores the old behaviour. */
export function observationDedupeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VIPER_DEDUPE_OBSERVATIONS?.trim().toLowerCase() !== "off";
}

function pointer(first: ToolStepRecord, repeat: ToolStepRecord, times: number): string {
  const args = repeat.call.arguments as Record<string, unknown>;
  const target = normalizedPath(args.path) ?? String(args.pattern ?? "");
  return `[Hasil ${baseName(repeat.call.name)}${target ? `(${target.slice(0, 80)})` : ""} identik dengan langkah #${first.callIndex} `
    + `(pembacaan ke-${times}, ${repeat.text.length} karakter): isinya sama persis dan sudah ada di konteks di atas. `
    + "Pakai itu, jangan baca ulang; lanjutkan ke edit atau eksekusi.]";
}

function incomplete(block: ToolResultMessage["content"][number]): boolean {
  if (block.type === "text") return isCompactedToolText(block.text) || /^\[(?:Image|Audio) omitted/.test(block.text);
  return block.type !== "json";
}

export function dedupeRepeatedObservations(messages: readonly Message[], steps: readonly ToolStepRecord[]): Message[] {
  const seen = new Map<string, { first: ToolStepRecord; times: number }>();
  const notes = new Map<number, string>();
  for (const step of steps) {
    if (!DEDUPE_TOOLS.has(baseName(step.call.name)) || step.result.outcome !== "success" || !step.logicalOk || step.text.length < MIN_CHARS) continue;
    if (step.result.content.some(incomplete)) continue;
    const key = createHash("sha256").update(step.call.name).update("\0").update(JSON.stringify(step.result.content)).digest("hex");
    const entry = seen.get(key);
    if (!entry) { seen.set(key, { first: step, times: 1 }); continue; }
    entry.times += 1;
    notes.set(step.msgIndex, pointer(entry.first, step, entry.times));
  }
  if (notes.size === 0) return [...messages];
  return messages.map((message, index) => {
    const note = notes.get(index);
    if (note === undefined) return message;
    const result = message as ToolResultMessage;
    const projected: ToolResultMessage = { ...result, content: [{ type: "text", text: note }] };
    repeatedOriginals.set(projected, originalObservation(result));
    return projected;
  });
}
