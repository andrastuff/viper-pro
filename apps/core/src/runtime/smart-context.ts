import type { AssistantMessage, Message, ToolCall, ToolResultMessage } from "viper-engine";

export const KEEP_RECENT_TOOL_MESSAGES = 6;
const MAX_PRUNE_MIN_CHARS = 500;
const MAX_READ_SUPERSEDE_MIN_CHARS = 160;
const NOISY_OBSERVATION_TOOLS = new Set([
  "os_file_read", "os_grep", "os_directory_list", "os_code_outline", "os_shell_exec",
  "os_git_diff", "os_project_check", "browser_fetch", "browser_extract", "web_search",
]);
const FILE_READ_TOOLS = new Set(["os_file_read"]);
const FILE_WRITE_TOOLS = new Set(["os_file_write", "os_file_edit"]);
const CODE_FILE_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx|py|json)$/i;

export interface ToolStepRecord {
  readonly callIndex: number;
  readonly msgIndex: number;
  readonly call: ToolCall;
  readonly result: ToolResultMessage;
  readonly text: string;
  readonly logicalOk: boolean;
}

export interface RecoveredPitfall {
  readonly tool: string;
  readonly errorSnippet: string;
  readonly recoverySnippet: string;
}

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

function normalizedPath(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return raw.trim().replace(/\\/g, "/");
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

function stableArgs(args: Record<string, unknown>): string {
  const keys = Object.keys(args).sort();
  return JSON.stringify(Object.fromEntries(keys.map(k => [k, args[k]])));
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
  if (step.call.name !== "os_shell_exec" || !step.logicalOk) return false;
  const cmd = String(step.call.arguments.command ?? "");
  return /\b(typecheck|tsc|vitest|pytest|eslint|node\s+.*--test)\b/i.test(cmd);
}

function recordReadStep(
  step: ToolStepRecord,
  file: string,
  lastReadByFile: Map<string, { msgIndex: number; file: string }>,
  superseded: Map<number, string>,
) {
  const prev = lastReadByFile.get(file);
  if (prev) superseded.set(prev.msgIndex, `[Superseded: file ${file} dibaca ulang pada langkah #${step.callIndex}.]`);
  lastReadByFile.set(file, { msgIndex: step.msgIndex, file });
}

function recordWriteStep(
  step: ToolStepRecord,
  file: string,
  lastReadByFile: Map<string, { msgIndex: number; file: string }>,
  superseded: Map<number, string>,
  dirty: Set<string>,
) {
  if (CODE_FILE_EXT.test(file)) dirty.add(file);
  const prev = lastReadByFile.get(file);
  if (!prev) return;
  superseded.set(prev.msgIndex, `[Superseded: file ${file} telah diubah pada langkah #${step.callIndex}; baca ulang jika perlu isi terbaru.]`);
  lastReadByFile.delete(file);
}

function findSupersededReadsAndDirty(steps: readonly ToolStepRecord[]) {
  const lastReadByFile = new Map<string, { msgIndex: number; file: string }>();
  const superseded = new Map<number, string>();
  const dirty = new Set<string>();
  for (const step of steps) {
    if (isVerificationCommand(step)) dirty.clear();
    const file = normalizedPath(step.call.arguments.path);
    if (!file || !step.logicalOk) continue;
    if (FILE_READ_TOOLS.has(step.call.name)) recordReadStep(step, file, lastReadByFile, superseded);
    if (FILE_WRITE_TOOLS.has(step.call.name)) recordWriteStep(step, file, lastReadByFile, superseded, dirty);
  }
  return { superseded, dirtyFiles: [...dirty] };
}

function errorSignature(text: string): string {
  return text.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().slice(0, 120);
}

function detectRepeatedCall(recent: readonly ToolStepRecord[]): string | undefined {
  const counts = new Map<string, { count: number; failures: number; name: string }>();
  for (const step of recent) {
    const key = `${step.call.name}:${stableArgs(step.call.arguments as Record<string, unknown>)}`;
    const entry = counts.get(key) ?? { count: 0, failures: 0, name: step.call.name };
    entry.count += 1;
    if (!step.logicalOk) entry.failures += 1;
    counts.set(key, entry);
  }
  for (const entry of counts.values()) {
    if (entry.count >= 3 || (entry.count >= 2 && entry.failures === entry.count)) {
      return `Tool '${entry.name}' dipanggil berulang (${entry.count}x) dengan argumen identik (${entry.failures}x gagal). Ubah pendekatan atau periksa akar errornya.`;
    }
  }
  return undefined;
}

const VERIFY_FAIL_TOOLS = new Set(["os_shell_exec", "os_project_check"]);

function detectEditThrashing(recent: readonly ToolStepRecord[]): string | undefined {
  const verifyFailures = recent.filter(step => !step.logicalOk && VERIFY_FAIL_TOOLS.has(step.call.name)).length;
  if (verifyFailures < 2) return undefined;
  const editsByFile = new Map<string, number>();
  for (const step of recent) {
    if (!FILE_WRITE_TOOLS.has(step.call.name)) continue;
    const file = normalizedPath(step.call.arguments.path);
    if (!file) continue;
    const next = (editsByFile.get(file) ?? 0) + 1;
    if (next >= 3) return `File '${file}' diedit ${next}x sambil gagal verifikasi ${verifyFailures}x. Berhenti mengedit berulang: baca file pemanggil/error lengkap atau gunakan os_git_rollback.`;
    editsByFile.set(file, next);
  }
  return undefined;
}

function detectConsecutiveErrors(recent: readonly ToolStepRecord[]): string | undefined {
  const tail = recent.slice(-3);
  if (tail.length < 3 || tail.some(step => step.logicalOk)) return undefined;
  const sigs = new Set(tail.map(step => `${step.call.name}:${errorSignature(step.text)}`));
  if (sigs.size === 1) {
    return `3 langkah terakhir pada '${tail[0]!.call.name}' menghasilkan kegagalan identik. Hentikan pengulangan dan diagnosa penyebabnya.`;
  }
  return undefined;
}

function detectThrashing(steps: readonly ToolStepRecord[]): string | undefined {
  const recent = steps.slice(-10);
  if (recent.length < 2) return undefined;
  return detectRepeatedCall(recent) ?? detectEditThrashing(recent) ?? detectConsecutiveErrors(recent);
}

function collectRecoveredPitfalls(steps: readonly ToolStepRecord[]): RecoveredPitfall[] {
  const firstFail = new Map<string, ToolStepRecord>();
  const out: RecoveredPitfall[] = [];
  for (const step of steps) {
    if (FILE_WRITE_TOOLS.has(step.call.name) && step.logicalOk) { firstFail.clear(); continue; }
    if (step.call.name === "os_project_check") continue;
    if (!step.logicalOk) {
      if (!firstFail.has(step.call.name)) firstFail.set(step.call.name, step);
      continue;
    }
    const failed = firstFail.get(step.call.name);
    if (!failed) continue;
    firstFail.delete(step.call.name);
    out.push({
      tool: step.call.name,
      errorSnippet: failed.text.slice(0, 180),
      recoverySnippet: stableArgs(step.call.arguments as Record<string, unknown>).slice(0, 180),
    });
  }
  return out;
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

function summarizeOldStep(step: ToolStepRecord): string {
  const args = step.call.arguments as Record<string, unknown>;
  const target = normalizedPath(args.path) ?? String(args.pattern ?? args.command ?? args.url ?? "");
  const label = target ? `(${target.slice(0, 60)})` : "";
  const status = step.logicalOk ? "ok" : "error";
  return `[Ringkas langkah lama #${step.callIndex} | ${step.call.name}${label} | ${status}, ${step.text.length} chars]`;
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
export const PRUNE_BATCH = 8;

/** Highest step number that may be pruned: moves only in PRUNE_BATCH jumps, always at least KEEP_RECENT_TOOL_MESSAGES behind the tail. */
function frozenBoundary(totalSteps: number): number {
  return Math.floor(Math.max(0, totalSteps - KEEP_RECENT_TOOL_MESSAGES) / PRUNE_BATCH) * PRUNE_BATCH;
}

function pruneToolMessages(messages: readonly Message[], analysis: ContextAnalysis): Message[] {
  const boundary = frozenBoundary(analysis.steps.length);
  if (boundary === 0) return [...messages];
  // Supersede is decided on the frozen part only, so a re-read/edit never rewrites an old message before the next boundary.
  const frozen = analysis.steps.filter(step => step.callIndex <= boundary);
  const superseded = findSupersededReadsAndDirty(frozen).superseded;
  const byMsg = new Map(frozen.map(step => [step.msgIndex, step]));
  return messages.map((msg, idx) => {
    const step = byMsg.get(idx);
    if (!step) return msg;
    const supersededNote = superseded.get(idx);
    if (supersededNote && step.text.length > MAX_READ_SUPERSEDE_MIN_CHARS) return compactedMessage(step.result, supersededNote);
    if (step.text.length > MAX_PRUNE_MIN_CHARS && NOISY_OBSERVATION_TOOLS.has(step.call.name)) return compactedMessage(step.result, summarizeOldStep(step));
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
  steps.forEach((step, index) => {
    const parts: string[] = [];
    const dirty = timeline[index]!;
    const key = dirty.join("|");
    if (dirty.length > 0 && key !== lastDirty) {
      parts.push(`[VERIFIKASI TERTUNDA] File kode diubah sejak cek terakhir: ${dirty.slice(0, 6).join(", ")}. Jalankan os_project_check untuk memastikan lintas-file tetap valid.`);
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
export function applySmartContext(messages: readonly Message[]): { readonly messages: readonly Message[]; readonly analysis: ContextAnalysis } {
  const analysis = analyzeMessageHistory(messages);
  const pruned = pruneToolMessages(messages, analysis);
  const notes = steeringNotes(analysis.steps);
  const annotated = notes.size === 0 ? pruned : pruned.map((msg, idx) => (notes.has(idx) ? withNote(msg, notes.get(idx)!) : msg));
  return { messages: annotated, analysis };
}