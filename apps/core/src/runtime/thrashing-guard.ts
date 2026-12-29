import type { ToolCall, ToolResultMessage } from "viper-engine";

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

const FILE_WRITE_TOOLS = new Set(["os_file_write", "os_file_edit"]);
const VERIFY_FAIL_TOOLS = new Set(["os_shell_exec", "os_project_check"]);
const SHELL_EXEC_TOOLS = new Set(["os_shell_exec", "sandbox_exec"]);

/** MCP-style aliases ("os__os_file_read") follow the same rules as the plain name. */
export const baseToolName = (name: string) => { const at = name.lastIndexOf("__"); return at === -1 ? name : name.slice(at + 2); };

export function normalizedPath(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return raw.trim().replace(/\\/g, "/");
}

export function stableArgs(args: Record<string, unknown> | null | undefined): string {
  if (!args || typeof args !== "object") return "{}";
  const keys = Object.keys(args).sort();
  return JSON.stringify(Object.fromEntries(keys.map(k => [k, args[k]])));
}

function errorSignature(text: string): string {
  return text.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().slice(0, 120);
}

const WINDOW = 10;
type CallKeys = Map<ToolStepRecord, string>;

function callKey(step: ToolStepRecord, name: string, keys?: CallKeys): string {
  const cached = keys?.get(step);
  if (cached !== undefined) return cached;
  const key = `${name}:${stableArgs(step.call.arguments as Record<string, unknown>)}`;
  keys?.set(step, key);
  return key;
}

function detectRepeatedCall(recent: readonly ToolStepRecord[], keys?: CallKeys): string | undefined {
  const counts = new Map<string, { count: number; failures: number; name: string }>();
  for (const step of recent) {
    // Compacted arguments lost the command, so different calls would look identical.
    if (step.call.arguments._compacted === true) continue;
    const name = baseToolName(step.call.name);
    const key = callKey(step, name, keys);
    const entry = counts.get(key) ?? { count: 0, failures: 0, name };
    entry.count += 1;
    if (!step.logicalOk) entry.failures += 1;
    counts.set(key, entry);
  }
  for (const entry of counts.values()) {
    if (entry.count >= 3 || (entry.count >= 2 && entry.failures === entry.count)) {
      return `Tool '${entry.name}' called repeatedly (${entry.count}x) with identical arguments (${entry.failures}x failed). Change approach or check the root cause of the error.`;
    }
  }
  return undefined;
}

function detectEditThrashing(recent: readonly ToolStepRecord[]): string | undefined {
  const verifyFailures = recent.filter(step => !step.logicalOk && VERIFY_FAIL_TOOLS.has(baseToolName(step.call.name))).length;
  if (verifyFailures < 2) return undefined;
  const editsByFile = new Map<string, number>();
  for (const step of recent) {
    if (!FILE_WRITE_TOOLS.has(baseToolName(step.call.name))) continue;
    const file = normalizedPath(step.call.arguments.path);
    if (!file) continue;
    const next = (editsByFile.get(file) ?? 0) + 1;
    if (next >= 3) return `File '${file}' edited ${next}x while verification failed ${verifyFailures}x. Stop repeated edits: read the caller file/full error or use os_git_rollback.`;
    editsByFile.set(file, next);
  }
  return undefined;
}

function detectConsecutiveErrors(recent: readonly ToolStepRecord[]): string | undefined {
  const tail = recent.slice(-3);
  if (tail.length < 3 || tail.some(step => step.logicalOk)) return undefined;
  const sigs = new Set(tail.map(step => `${baseToolName(step.call.name)}:${errorSignature(step.text)}`));
  if (sigs.size === 1) {
    return `3 langkah terakhir pada '${baseToolName(tail[0]!.call.name)}' menghasilkan kegagalan identik. Hentikan pengulangan dan diagnosa penyebabnya.`;
  }
  return undefined;
}

function detectShellFailureStreak(recent: readonly ToolStepRecord[]): string | undefined {
  const tail = recent.slice(-3);
  if (tail.length < 3) return undefined;
  if (tail.every(step => !step.logicalOk && SHELL_EXEC_TOOLS.has(baseToolName(step.call.name)))) {
    const multiLineHint = process.platform === "win32"
      ? "here-string (@' ... '@ | node --input-type=module -)"
      : "heredoc (node --input-type=module - <<'EOF' ... EOF)";
    return `os_shell_exec/sandbox_exec failed 3x in a row. Stop one-liners/guessing: inspect the file/schema with os_grep or os_file_read, or use ${multiLineHint} / a script file.`;
  }
  return undefined;
}

function recentAlert(recent: readonly ToolStepRecord[], keys?: CallKeys): string | undefined {
  if (recent.length < 2) return undefined;
  return detectRepeatedCall(recent, keys) ?? detectEditThrashing(recent) ?? detectConsecutiveErrors(recent) ?? detectShellFailureStreak(recent);
}

/** Detects doom-loops and repeated tool/edit failures in recent run steps. */
export function detectThrashing(steps: readonly ToolStepRecord[]): string | undefined {
  return recentAlert(steps.slice(-WINDOW));
}

/** Reuse serialized arguments only within overlapping windows of this history. */
export function thrashingTimeline(steps: readonly ToolStepRecord[]): (string | undefined)[] {
  const keys: CallKeys = new Map();
  return steps.map((_, index) => {
    if (index >= WINDOW) keys.delete(steps[index - WINDOW]!);
    return recentAlert(steps.slice(Math.max(0, index + 1 - WINDOW), index + 1), keys);
  });
}

/** Collects direct tool failures that recovered without intervening code edits (avoiding TDD false positives). */
export function collectRecoveredPitfalls(steps: readonly ToolStepRecord[]): RecoveredPitfall[] {
  const firstFail = new Map<string, ToolStepRecord>();
  const out: RecoveredPitfall[] = [];
  for (const step of steps) {
    const tool = baseToolName(step.call.name);
    if (FILE_WRITE_TOOLS.has(tool) && step.logicalOk) { firstFail.clear(); continue; }
    if (tool === "os_project_check") continue;
    if (!step.logicalOk) {
      if (!firstFail.has(tool)) firstFail.set(tool, step);
      continue;
    }
    const failed = firstFail.get(tool);
    if (!failed) continue;
    firstFail.delete(tool);
    out.push({
      tool,
      errorSnippet: failed.text.slice(0, 180),
      recoverySnippet: stableArgs(step.call.arguments as Record<string, unknown>).slice(0, 180),
    });
  }
  return out;
}
