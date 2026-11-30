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

function hasTool(set: ReadonlySet<string>, name: string): boolean {
  if (set.has(name)) return true;
  const sep = name.indexOf("__");
  return sep !== -1 && set.has(name.slice(sep + 2));
}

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

function detectShellFailureStreak(recent: readonly ToolStepRecord[]): string | undefined {
  const tail = recent.slice(-3);
  if (tail.length < 3) return undefined;
  if (tail.every(step => !step.logicalOk && hasTool(SHELL_EXEC_TOOLS, step.call.name))) {
    const multiLineHint = process.platform === "win32"
      ? "here-string (@' ... '@ | node --input-type=module -)"
      : "heredoc (node --input-type=module - <<'EOF' ... EOF)";
    return `os_shell_exec/sandbox_exec gagal 3x berturut-turut. Hentikan one-liner/tebakan: periksa file/skema dengan os_grep atau os_file_read, atau gunakan ${multiLineHint} / file skrip.`;
  }
  return undefined;
}

function detectRepeatedFileReads(recent: readonly ToolStepRecord[]): string | undefined {
  const readsSinceEdit = new Map<string, number>();
  for (const step of recent) {
    const file = normalizedPath(step.call.arguments.path);
    if (!file || !step.logicalOk) continue;
    if (FILE_WRITE_TOOLS.has(step.call.name)) {
      readsSinceEdit.delete(file);
      continue;
    }
    if (step.call.name === "os_file_read") {
      const next = (readsSinceEdit.get(file) ?? 0) + 1;
      readsSinceEdit.set(file, next);
      if (next >= 3) {
        return `File '${file}' sudah dibaca ${next}x tanpa ada perubahan. Gunakan isi yang sudah ada di konteks; untuk file <=250 baris baca sekali sekaligus.`;
      }
    }
  }
  return undefined;
}

const EXPLORATION_TOOLS = new Set(["os_file_read", "os_directory_list", "os_grep", "os_shell_exec", "sandbox_exec"]);

function detectExplorationDrift(steps: readonly ToolStepRecord[]): string | undefined {
  const window = steps.slice(-12);
  if (window.length < 10) return undefined;
  const exploratory = window.filter((s) => EXPLORATION_TOOLS.has(s.call.name)).length;
  const hasGlobalFind = window.some((s) => {
    const cmd = String((s.call.arguments as Record<string, unknown>)?.command ?? "");
    return /\bfind\s+\/(?:Users|home|var|etc)\b|\bps\s+aux\b/.test(cmd);
  });
  if (exploratory >= 10 || (exploratory >= 8 && hasGlobalFind)) {
    return `Terdeteksi drift eksplorasi (${exploratory} langkah baca/shell tanpa hasil akhir). Hentikan pencarian melebar (jangan find global atau membongkar script internal); rangkum fakta yang ada atau laporkan kendala langsung ke pengguna.`;
  }
  return undefined;
}

/** Detects doom-loops and repeated tool/edit failures in recent run steps. */
export function detectThrashing(steps: readonly ToolStepRecord[]): string | undefined {
  const recent = steps.slice(-10);
  if (recent.length < 2) return undefined;
  return detectRepeatedCall(recent)
    ?? detectRepeatedFileReads(recent)
    ?? detectEditThrashing(recent)
    ?? detectConsecutiveErrors(recent)
    ?? detectShellFailureStreak(recent)
    ?? detectExplorationDrift(steps);
}

/** Collects direct tool failures that recovered without intervening code edits (avoiding TDD false positives). */
export function collectRecoveredPitfalls(steps: readonly ToolStepRecord[]): RecoveredPitfall[] {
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
