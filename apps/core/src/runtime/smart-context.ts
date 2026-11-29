import type { AssistantMessage, Message, ToolCall, ToolResultMessage } from "viper-engine";
import {
  collectRecoveredPitfalls,
  detectThrashing,
  normalizedPath,
  type RecoveredPitfall,
  type ToolStepRecord,
} from "./thrashing-guard.js";
import { isObservationMaskingEnabled } from "./optimization-settings.js";

export type { RecoveredPitfall, ToolStepRecord };

export const KEEP_RECENT_TOOL_MESSAGES = 4;
const MAX_PRUNE_MIN_CHARS = 500;
const MAX_GENERIC_MASK_MIN_CHARS = 1200;
const MAX_READ_SUPERSEDE_MIN_CHARS = 160;
const NOISY_OBSERVATION_TOOLS = new Set([
  "os_file_read", "os_grep", "os_directory_list", "os_code_outline", "os_repo_map", "os_code_navigate",
  "os_shell_exec", "sandbox_exec", "os_git_diff", "os_project_check", "os_docker_logs", "os_process_list",
  "browser_fetch", "browser_extract", "browser_snapshot", "web_search", "web_read_document",
  "viper_usage", "workspace_briefing",
]);
const FILE_READ_TOOLS = new Set(["os_file_read"]);
const FILE_WRITE_TOOLS = new Set(["os_file_write", "os_file_edit"]);
const SCAN_TOOLS = new Set(["os_directory_list", "workspace_briefing", "project_memory_search"]);
const CODE_FILE_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx|py|json)$/i;

export interface ContextAnalysis {
  readonly steps: readonly ToolStepRecord[];
  readonly supersededByMsgIndex: ReadonlyMap<number, string>;
  readonly dirtyFiles: readonly string[];
  readonly thrashingAlert?: string | undefined;
  readonly recoveredPitfalls: readonly RecoveredPitfall[];
}

function blockText(block: Message["content"][number]): string[] {
  if (block.type === "text") return [block.text];
  if (block.type === "json") return [JSON.stringify(block.data)];
  return [];
}

function messageText(msg: Message): string {
  return msg.content.flatMap(blockText).join("\n");
}

function jsonRecordFailure(data: unknown): boolean {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const rec = data as Record<string, unknown>;
  if (rec.ok === false) return true;
  return typeof rec.exitCode === "number" && rec.exitCode !== 0;
}

function isLogicalFailure(msg: ToolResultMessage, text: string): boolean {
  if (msg.outcome === "error") return true;
  const jsonBlocks = msg.content.filter(b => b.type === "json");
  if (jsonBlocks.length > 0) return jsonBlocks.some(b => jsonRecordFailure(b.data));
  if (/"ok"\s*:\s*false/.test(text)) return true;
  const match = /"exitCode"\s*:\s*(\d+)/.exec(text);
  return match !== null && Number(match[1]) !== 0;
}

function pairToolSteps(messages: readonly Message[]): ToolStepRecord[] {
  const pending = new Map<string, ToolCall>();
  const steps: ToolStepRecord[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    if (msg.role === "assistant") {
      for (const call of (msg as AssistantMessage).toolCalls ?? []) pending.set(call.id, call);
      continue;
    }
    if (msg.role !== "tool") continue;
    const call = pending.get(msg.toolCallId);
    if (!call) continue;
    pending.delete(msg.toolCallId);
    const text = messageText(msg);
    steps.push({ callIndex: steps.length + 1, msgIndex: i, call, result: msg, text, logicalOk: !isLogicalFailure(msg, text) });
  }
  return steps;
}

function isVerificationCommand(step: ToolStepRecord): boolean {
  if (step.call.name === "os_project_check") return step.logicalOk;
  if ((step.call.name !== "os_shell_exec" && step.call.name !== "sandbox_exec") || !step.logicalOk) return false;
  const cmd = String(step.call.arguments.command ?? "");
  return /\b(typecheck|tsc|vitest|pytest|eslint|node\s+.*--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|lint|build)|cargo\s+test|go\s+test)\b/i.test(cmd);
}

function readChunkKey(step: ToolStepRecord, file: string): string {
  const args = step.call.arguments as Record<string, unknown>;
  const start = typeof args.startLine === "number" ? args.startLine : 1;
  const end = typeof args.endLine === "number" ? args.endLine : "end";
  return `${file}#${start}..${end}`;
}

function recordReadStep(
  step: ToolStepRecord,
  file: string,
  lastReadByChunk: Map<string, { msgIndex: number; file: string }>,
  superseded: Map<number, string>,
) {
  const chunkKey = readChunkKey(step, file);
  const prev = lastReadByChunk.get(chunkKey);
  if (prev) superseded.set(prev.msgIndex, `[Superseded: file ${file} bagian ini dibaca ulang pada langkah #${step.callIndex}.]`);
  lastReadByChunk.set(chunkKey, { msgIndex: step.msgIndex, file });
}

function recordWriteStep(
  step: ToolStepRecord,
  file: string,
  lastReadByChunk: Map<string, { msgIndex: number; file: string }>,
  superseded: Map<number, string>,
  dirty: Set<string>,
) {
  if (CODE_FILE_EXT.test(file)) dirty.add(file);
  for (const [chunkKey, prev] of [...lastReadByChunk.entries()]) {
    if (prev.file !== file) continue;
    superseded.set(prev.msgIndex, `[Superseded: file ${file} telah diubah pada langkah #${step.callIndex}; baca ulang jika perlu isi terbaru.]`);
    lastReadByChunk.delete(chunkKey);
  }
}

function findSupersededReadsAndDirty(steps: readonly ToolStepRecord[]) {
  const lastReadByFile = new Map<string, { msgIndex: number; file: string }>();
  const lastScanByKey = new Map<string, number>();
  const superseded = new Map<number, string>();
  const dirty = new Set<string>();
  for (const step of steps) {
    if (isVerificationCommand(step)) dirty.clear();
    if (step.logicalOk && SCAN_TOOLS.has(step.call.name)) {
      const scanKey = `${step.call.name}:${JSON.stringify(step.call.arguments ?? {})}`;
      const prevScan = lastScanByKey.get(scanKey);
      if (prevScan !== undefined) {
        superseded.set(prevScan, `[Superseded: hasil scan ${step.call.name} digantikan oleh langkah #${step.callIndex}.]`);
      }
      lastScanByKey.set(scanKey, step.msgIndex);
    }
    const file = normalizedPath(step.call.arguments.path);
    if (!file || !step.logicalOk) continue;
    if (FILE_READ_TOOLS.has(step.call.name)) recordReadStep(step, file, lastReadByFile, superseded);
    if (FILE_WRITE_TOOLS.has(step.call.name)) recordWriteStep(step, file, lastReadByFile, superseded, dirty);
  }
  return { superseded, dirtyFiles: [...dirty] };
}

/** Analyzes tool steps in the conversation for supersede pruning, dirty files, thrashing loops, and recoveries. */
export function analyzeMessageHistory(messages: readonly Message[]): ContextAnalysis {
  const steps = pairToolSteps(messages);
  const { superseded, dirtyFiles } = findSupersededReadsAndDirty(steps);
  return {
    steps,
    supersededByMsgIndex: superseded,
    dirtyFiles,
    ...(detectThrashing(steps) ? { thrashingAlert: detectThrashing(steps) } : {}),
    recoveredPitfalls: collectRecoveredPitfalls(steps),
  };
}

function extractObservationMeta(step: ToolStepRecord): string {
  const trimmed = step.text.trim();
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const parts: string[] = [];
      if (typeof obj.startLine === "number" && typeof obj.endLine === "number") {
        const total = typeof obj.totalLines === "number" ? `/${obj.totalLines}` : "";
        parts.push(`lines=${obj.startLine}..${obj.endLine}${total}`);
      }
      if (typeof obj.sha256 === "string" && obj.sha256.length >= 12) {
        parts.push(`sha256=${obj.sha256.slice(0, 12)}`);
      }
      if (!step.logicalOk) {
        const errObj = obj.error && typeof obj.error === "object" ? (obj.error as Record<string, unknown>) : undefined;
        const errMsg = typeof errObj?.message === "string" ? errObj.message
          : typeof obj.error === "string" ? obj.error
          : typeof obj.stderr === "string" ? obj.stderr.split(/\r?\n/)[0]
          : undefined;
        if (errMsg) parts.push(`err=${errMsg.replace(/\s+/g, " ").slice(0, 80)}`);
      }
      if (parts.length > 0) return `, ${parts.join(", ")}`;
    } catch {
      // fall through to plain-text error extraction
    }
  }
  if (!step.logicalOk) {
    const firstLine = trimmed.split(/\r?\n/).find(l => l.trim().length > 0);
    if (firstLine) return `, err=${firstLine.trim().slice(0, 80)}`;
  }
  return "";
}

function summarizeOldStep(step: ToolStepRecord): string {
  const args = step.call.arguments as Record<string, unknown>;
  const target = normalizedPath(args.path) ?? String(args.pattern ?? args.command ?? args.url ?? "");
  const label = target ? `(${target.slice(0, 60)})` : "";
  const status = step.logicalOk ? "ok" : "error";
  const meta = extractObservationMeta(step);
  return `[Ringkas langkah lama #${step.callIndex} | ${step.call.name}${label} | ${status}${meta}, ${step.text.length} chars]`;
}

function compactedMessage(msg: ToolResultMessage, note: string): ToolResultMessage {
  const media = msg.content.filter(b => b.type === "image" || b.type === "audio");
  return { ...msg, content: [{ type: "text", text: note }, ...media] };
}

/**
 * Anthropic's prompt cache matches an exact PREFIX. Anything that changes an earlier message (or the system text before the
 * history) on every step forces the whole history to be rewritten to the cache (measured: ~96% of a 340k-token context rewritten
 * on ~25 of 56 steps of one run). So every transformation here must be a pure function of the history UP TO a point, and may only
 * change at coarse boundaries: pruning happens in batches of PRUNE_BATCH steps, and steering notes are attached once, permanently,
 * to the tool result that triggered them instead of being rewritten into the system message each step.
 */
export const PRUNE_BATCH = 4;

/** Highest step number that may be pruned: moves only in PRUNE_BATCH jumps, always at least KEEP_RECENT_TOOL_MESSAGES behind the tail. */
function frozenBoundary(totalSteps: number): number {
  return Math.floor(Math.max(0, totalSteps - KEEP_RECENT_TOOL_MESSAGES) / PRUNE_BATCH) * PRUNE_BATCH;
}

function pruneToolMessages(
  messages: readonly Message[],
  analysis: ContextAnalysis,
  cachedPrefixMsgCount = 0,
): Message[] {
  const boundary = frozenBoundary(analysis.steps.length);
  if (boundary === 0) return [...messages];
  // Supersede is decided on the frozen part only, so a re-read/edit never rewrites an old message before the next boundary.
  const frozen = analysis.steps.filter(step => step.callIndex <= boundary);
  const superseded = findSupersededReadsAndDirty(frozen).superseded;
  const byMsg = new Map(frozen.map(step => [step.msgIndex, step]));
  return messages.map((msg, idx) => {
    // Never mutate messages inside an already-cached provider prefix.
    if (idx < cachedPrefixMsgCount) return msg;
    const step = byMsg.get(idx);
    if (!step) return msg;
    const supersededNote = superseded.get(idx);
    if (supersededNote && step.text.length > MAX_READ_SUPERSEDE_MIN_CHARS) return compactedMessage(step.result, supersededNote);
    const shouldMaskNoisy = step.logicalOk && step.text.length > MAX_PRUNE_MIN_CHARS && NOISY_OBSERVATION_TOOLS.has(step.call.name);
    const shouldMaskLarge = step.text.length > MAX_GENERIC_MASK_MIN_CHARS;
    if (shouldMaskNoisy || shouldMaskLarge) return compactedMessage(step.result, summarizeOldStep(step));
    return msg;
  });
}

/** Files with code edits not yet followed by a passing check, after each step (same rules as findSupersededReadsAndDirty). */
function dirtyTimeline(steps: readonly ToolStepRecord[]): string[][] {
  const dirty = new Set<string>();
  return steps.map(step => {
    if (isVerificationCommand(step)) dirty.clear();
    const file = normalizedPath(step.call.arguments.path);
    if (file && step.logicalOk && FILE_WRITE_TOOLS.has(step.call.name) && CODE_FILE_EXT.test(file)) dirty.add(file);
    return [...dirty];
  });
}

/**
 * Steering notes keyed by the message index of the tool result that triggered them. A note exists only when the state CHANGED at
 * that step (new dirty set, new thrashing alert), and depends only on the history up to that step, so the message never changes again.
 */
function steeringNotes(steps: readonly ToolStepRecord[]): Map<number, string> {
  const timeline = dirtyTimeline(steps);
  const notes = new Map<number, string>();
  let lastDirty = "";
  let lastAlert: string | undefined;
  let stepsSinceDirtyChange = 0;
  steps.forEach((step, index) => {
    const parts: string[] = [];
    const dirty = timeline[index]!;
    const key = dirty.join("|");
    if (dirty.length > 0 && key !== lastDirty) {
      parts.push(`[VERIFIKASI TERTUNDA] File kode diubah sejak cek terakhir: ${dirty.slice(0, 6).join(", ")}. Jalankan os_project_check untuk memastikan lintas-file tetap valid.`);
      stepsSinceDirtyChange = 0;
    } else if (dirty.length > 0) {
      stepsSinceDirtyChange++;
      if (stepsSinceDirtyChange === 3) {
        parts.push(`[DIRTY-FILE GUARD] Masih ada ${dirty.length} file kode belum diverifikasi (${dirty.slice(0, 4).join(", ")}). Jalankan os_project_check sebelum mengakhiri tugas.`);
      }
    } else {
      stepsSinceDirtyChange = 0;
    }
    lastDirty = key;
    const alert = detectThrashing(steps.slice(Math.max(0, index - 9), index + 1));
    if (alert && alert !== lastAlert) parts.push(`[THRASHING GUARD] ${alert}`);
    lastAlert = alert;
    if (parts.length > 0) notes.set(step.msgIndex, parts.join("\n"));
  });
  return notes;
}

function withNote(msg: Message, note: string): Message {
  return { ...msg, content: [...msg.content, { type: "text", text: `\n${note}` }] } as Message;
}

/**
 * Smart Working Memory: batched supersede + old-observation pruning, and steering alerts (thrashing guard, pending verification)
 * attached to the tool result that caused them. The system messages and every message before the newest batch stay byte-identical
 * between steps, so the provider's prompt cache keeps hitting. The tracker-based list of other runs' dirty files is deliberately not
 * injected: it changes between steps, and the file tools already report `dirtyFilesRemaining` themselves.
 */
export function applySmartContext(
  messages: readonly Message[],
  options?: { readonly observationMasking?: boolean; readonly cachedPrefixMsgCount?: number },
): { readonly messages: readonly Message[]; readonly analysis: ContextAnalysis } {
  const cachedPrefix = Math.max(0, options?.cachedPrefixMsgCount ?? 0);
  const analysis = analyzeMessageHistory(messages);
  const maskEnabled = options?.observationMasking ?? isObservationMaskingEnabled();
  const pruned = maskEnabled ? pruneToolMessages(messages, analysis, cachedPrefix) : [...messages];
  const notes = steeringNotes(analysis.steps);
  const annotated = notes.size === 0 ? pruned : pruned.map((msg, idx) => (idx >= cachedPrefix && notes.has(idx) ? withNote(msg, notes.get(idx)!) : msg));
  return { messages: annotated, analysis };
}