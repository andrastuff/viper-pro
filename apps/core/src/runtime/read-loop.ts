import { createHash } from "node:crypto";
import { baseToolName as base, normalizedPath, type ToolStepRecord } from "./thrashing-guard.js";

/**
 * Read loops. Counts repeated overlapping reads per file since that file was last written or observed with changed
 * content. Reading non-overlapping slices (e.g. 1..100, 101..200, 201..300) or re-reading an updated log file never
 * triggers a loop warning, while repeated identical/overlapping slices (>= 50%) catches real read-loop thrashing.
 */
export const READ_LOOP_THRESHOLD = 3;
const DEFAULT_READ_SPAN = 250;
const OVERLAP_RATIO = 0.5;
const READ_TOOLS = new Set(["os_file_read", "os_code_outline"]);
const WRITE_TOOLS = new Set(["os_file_write", "os_file_edit"]);
/** History reads: the same message/page re-read returns text already in context (measured: 11 calls in run 79a1840a). */
const CONVERSATION_READ = "conversation_read";
export const CONVERSATION_KEY_PREFIX = "conversation:";

function argText(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/** Identity of one conversation_read page: conversation + message/offset, or start position (or latest page). */
export function conversationReadKey(args: Record<string, unknown>): string | undefined {
  const conversation = argText(args.conversationId);
  if (!conversation) return undefined;
  const message = argText(args.messageId);
  const page = message ? `msg:${message}@${positiveInt(args.offset) ?? 0}`
    : `from:${argText(args.fromPosition) ?? "latest"}:${positiveInt(args.maxMessages) ?? 10}${args.includeToolIndex === true ? ":tools" : ""}`;
  return `${CONVERSATION_KEY_PREFIX}${conversation}#${page}`;
}

type LineRange = readonly [number, number];
interface ReadState { intervals: LineRange[]; rangeDigests: Map<string, string>; redundant: number }

function positiveInt(value: unknown): number | undefined {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : undefined;
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

function resultJson(step: ToolStepRecord): Record<string, unknown> | undefined {
  const block = step.result.content.find(item => item.type === "json");
  if (block?.type === "json") return asRecord(block.data);
  const trimmed = step.text.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try { return asRecord(JSON.parse(trimmed)); } catch { return undefined; }
}

function rangeFromData(data: Record<string, unknown>): LineRange | undefined {
  const start = positiveInt(data.startLine);
  if (start === undefined) return undefined;
  const end = positiveInt(data.endLine);
  if (end !== undefined && end >= start) return [start, end];
  const contentEnd = typeof data.content === "string" ? start + Math.max(0, data.content.split(/\r?\n/).length - 1) : undefined;
  return [start, contentEnd ?? start + DEFAULT_READ_SPAN - 1];
}

function rangeFromStep(step: ToolStepRecord, name: string): LineRange {
  if (name === "os_code_outline") return [1, DEFAULT_READ_SPAN];
  // One page per key; its char offset/position is already part of the key, so the range is constant.
  if (name === CONVERSATION_READ) return [1, 1];
  const data = resultJson(step);
  const fromResult = data ? rangeFromData(data) : undefined;
  if (fromResult) return fromResult;
  const args = step.call.arguments as Record<string, unknown>;
  const start = positiveInt(args.startLine ?? args.offset) ?? 1;
  const end = positiveInt(args.endLine ?? args.limit);
  return [start, end !== undefined && end >= start ? end : start + DEFAULT_READ_SPAN - 1];
}

function overlapFraction(intervals: readonly LineRange[], [start, end]: LineRange): number {
  let covered = 0;
  for (const [a, b] of intervals) {
    if (b < start || a > end) continue;
    covered += Math.min(end, b) - Math.max(start, a) + 1;
  }
  return covered / Math.max(1, end - start + 1);
}

function mergeRange(intervals: readonly LineRange[], next: LineRange): LineRange[] {
  const sorted = [...intervals, next].sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of sorted) {
    const prev = merged.at(-1);
    if (prev && start <= prev[1] + 1) prev[1] = Math.max(prev[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function stepKey(file: string, name: string, args: Record<string, unknown>): string {
  if (name === "os_code_outline" && typeof args.query === "string" && args.query.trim()) {
    return `${file}#outline:${args.query.trim().toLowerCase()}`;
  }
  const column = positiveInt(args.startColumn) ?? 1;
  if (column > 1) return `${file}#column:${positiveInt(args.startLine) ?? 1}:${column}`;
  return file;
}

function clearFileKeys(reads: Map<string, ReadState>, file: string): void {
  reads.delete(file);
  for (const key of [...reads.keys()]) {
    if (key.startsWith(`${file}#outline:`) || key.startsWith(`${file}#column:`)) reads.delete(key);
  }
}

/** Each display-truncated result names a fresh `.viper/tmp/mcp-output-<time>-<uuid>.txt`, so it never takes part in the digest. */
const OVERFLOW_PATH = /\S*\.viper[\\/]tmp[\\/][^\s"',]+/g;

/** Digest of what the file said, not of the result envelope: identical re-reads must hash the same. */
function contentDigest(step: ToolStepRecord): string {
  const data = resultJson(step);
  const source = typeof data?.sha256 === "string" ? data.sha256
    : typeof data?.content === "string" ? data.content
      : step.text.replace(OVERFLOW_PATH, "");
  return createHash("sha1").update(source).digest("hex").slice(0, 12);
}

function recordReadStep(
  reads: Map<string, ReadState>,
  step: ToolStepRecord,
  file: string,
  name: string,
): number {
  const key = stepKey(file, name, step.call.arguments as Record<string, unknown>);
  const range = rangeFromStep(step, name);
  const rangeKey = `${range[0]}:${range[1]}`;
  const digest = contentDigest(step);
  const prev = reads.get(key);
  if (prev?.rangeDigests.get(rangeKey) && prev.rangeDigests.get(rangeKey) !== digest) {
    reads.set(key, { intervals: [range], rangeDigests: new Map([[rangeKey, digest]]), redundant: 0 });
    return 1;
  }
  const state = prev ?? { intervals: [], rangeDigests: new Map<string, string>(), redundant: 0 };
  const overlapping = state.intervals.length > 0 && overlapFraction(state.intervals, range) >= OVERLAP_RATIO;
  const redundant = overlapping ? state.redundant + 1 : state.redundant;
  state.rangeDigests.set(rangeKey, digest);
  reads.set(key, { intervals: mergeRange(state.intervals, range), rangeDigests: state.rangeDigests, redundant });
  // A fresh slice is not part of the loop, even after an earlier one: only an overlapping read reports the count.
  return overlapping ? 1 + redundant : 1;
}

/** Tracks per-file overlapping read counts since last write or changed content; shared by steering notes and self-check. */
export function overlappingReadStats(
  steps: readonly ToolStepRecord[],
  options?: { readonly includeOutline?: boolean },
): { readonly counts: Map<string, number>; readonly stepCounts: Map<number, { readonly file: string; readonly count: number }> } {
  const includeOutline = options?.includeOutline ?? true;
  const reads = new Map<string, ReadState>();
  const stepCounts = new Map<number, { readonly file: string; readonly count: number }>();

  steps.forEach((step, index) => {
    const args = step.call.arguments as Record<string, unknown>;
    const name = base(step.call.name);
    const file = name === CONVERSATION_READ ? conversationReadKey(args) : normalizedPath(args.path);
    if (!file || !step.logicalOk) return;
    if (name === CONVERSATION_READ) { stepCounts.set(index, { file, count: recordReadStep(reads, step, file, name) }); return; }
    if (WRITE_TOOLS.has(name)) { clearFileKeys(reads, file); return; }
    if (!READ_TOOLS.has(name) || (!includeOutline && name === "os_code_outline")) return;
    stepCounts.set(index, { file, count: recordReadStep(reads, step, file, name) });
  });

  const counts = new Map<string, number>();
  for (const [key, state] of reads) counts.set(key, 1 + state.redundant);
  return { counts, stepCounts };
}

export function readLoopNotes(steps: readonly ToolStepRecord[]): Map<number, string> {
  const notes = new Map<number, string>();
  const { stepCounts } = overlappingReadStats(steps, { includeOutline: true });
  for (const [index, entry] of stepCounts) {
    if (entry.count < READ_LOOP_THRESHOLD || entry.count % READ_LOOP_THRESHOLD !== 0) continue;
    if (entry.file.startsWith(CONVERSATION_KEY_PREFIX)) {
      notes.set(index, `[READ LOOP] conversation_read halaman/pesan yang sama sudah dibaca ${entry.count}x; isinya sudah ada di konteks di atas. `
        + "Jangan pakai conversation_read untuk mengambil ulang hasil tool run ini: pakai hasil yang ada, atau jalankan ulang perintah kecilnya bila butuh angka terbaru.");
      continue;
    }
    notes.set(index, `[READ LOOP] ${entry.file} bagian yang sama sudah dibaca ${entry.count}x tanpa diubah; isinya sudah ada di konteks di atas. `
      + "Berhenti membaca ulang: putuskan perubahannya lalu edit atau jalankan, atau tanyakan ke pengguna jika informasinya kurang.");
  }
  return notes;
}
