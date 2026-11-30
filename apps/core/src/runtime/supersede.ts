import { baseToolName, normalizedPath, type ToolStepRecord } from "./thrashing-guard.js";

/** Supersede: an old file read is replaced only when a newer copy of the SAME range exists or the file was edited since. */
const FILE_READ_TOOLS = new Set(["os_file_read"]);
const SCAN_TOOLS = new Set(["os_directory_list", "workspace_briefing", "project_memory_search"]);
export const FILE_WRITE_TOOLS = new Set(["os_file_write", "os_file_edit"]);
export const CODE_FILE_EXT = /.(?:[cm]?ts|tsx|[cm]?js|jsx|py|json)$/i;

export function isVerificationCommand(step: ToolStepRecord): boolean {
  if (step.call.name === "os_project_check") return step.logicalOk;
  if ((step.call.name !== "os_shell_exec" && step.call.name !== "sandbox_exec") || !step.logicalOk) return false;
  const cmd = String(step.call.arguments.command ?? "");
  return /\b(typecheck|tsc|vitest|pytest|eslint|node\s+.*--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|lint|build)|cargo\s+test|go\s+test)\b/i.test(cmd);
}

function recordReadStep(
  step: ToolStepRecord,
  file: string,
  lastReadByFile: Map<string, { msgIndex: number; file: string }>,
  superseded: Map<number, string>,
) {
  // Only a read of the SAME range replaces an older copy: reading lines 100-150 must not erase lines 1-50.
  const args = step.call.arguments as Record<string, unknown>;
  const key = `${file}#${String(args.startLine ?? args.offset ?? "")}-${String(args.endLine ?? args.limit ?? "")}`;
  const prev = lastReadByFile.get(key);
  if (prev) superseded.set(prev.msgIndex, `[Superseded: file ${file} dibaca ulang pada langkah #${step.callIndex}.]`);
  lastReadByFile.set(key, { msgIndex: step.msgIndex, file });
}

function recordWriteStep(
  step: ToolStepRecord,
  file: string,
  lastReadByFile: Map<string, { msgIndex: number; file: string }>,
  superseded: Map<number, string>,
  dirty: Set<string>,
) {
  if (CODE_FILE_EXT.test(file)) dirty.add(file);
  for (const [key, prev] of [...lastReadByFile]) {
    if (prev.file !== file) continue;
    superseded.set(prev.msgIndex, `[Superseded: file ${file} telah diubah pada langkah #${step.callIndex}; baca ulang jika perlu isi terbaru.]`);
    lastReadByFile.delete(key);
  }
}

/** A repeated identical scan (same tool and arguments) supersedes the earlier result. */
function recordScanStep(step: ToolStepRecord, lastScanByKey: Map<string, number>, superseded: Map<number, string>) {
  const scanKey = `${step.call.name}:${JSON.stringify(step.call.arguments ?? {})}`;
  const prevScan = lastScanByKey.get(scanKey);
  if (prevScan !== undefined) superseded.set(prevScan, `[Superseded: hasil scan ${step.call.name} digantikan oleh langkah #${step.callIndex}.]`);
  lastScanByKey.set(scanKey, step.msgIndex);
}

export function findSupersededReadsAndDirty(steps: readonly ToolStepRecord[]) {
  const lastReadByFile = new Map<string, { msgIndex: number; file: string }>();
  const lastScanByKey = new Map<string, number>();
  const superseded = new Map<number, string>();
  const dirty = new Set<string>();
  for (const step of steps) {
    if (isVerificationCommand(step)) dirty.clear();
    if (step.logicalOk && SCAN_TOOLS.has(baseToolName(step.call.name))) recordScanStep(step, lastScanByKey, superseded);
    const file = normalizedPath(step.call.arguments.path);
    if (!file || !step.logicalOk) continue;
    const name = baseToolName(step.call.name);
    if (FILE_READ_TOOLS.has(name)) recordReadStep(step, file, lastReadByFile, superseded);
    if (FILE_WRITE_TOOLS.has(name)) recordWriteStep(step, file, lastReadByFile, superseded, dirty);
  }
  return { superseded, dirtyFiles: [...dirty] };
}
