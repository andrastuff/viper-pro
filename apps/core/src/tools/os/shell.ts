import { detectOs } from "./detector.js";
import { spawnShell } from "./shell-runner.js";
import { TOOL_TIMEOUT_DEFAULT_MS, TOOL_TIMEOUT_MAX_MS } from "../../config/limits.js";
import type { ShellExecOptions, ShellExecResult } from "./types.js";
import { shellHint } from "./shell-hints.js";
import { findShellPitfall, rewritePowerShellAndChain, type ShellPitfall } from "./shell-guard.js";
import { isCompactShellOutputEnabled } from "../../runtime/optimization-settings.js";

function shellArgs(platform: string, command: string): string[] {
  if (platform !== "win32") return ["-c", command];
  return ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(powerShellScript(command), "utf16le").toString("base64")];
}

function pitfallResult(shell: string, command: string, pitfall: ShellPitfall): ShellExecResult {
  return { shell, command, stdout: "", stderr: pitfall.stderr, suggestion: pitfall.suggestion,
    exitCode: 2, durationMs: 0, timedOut: false, truncated: false };
}

function assertShellRequest(command: string, options: ShellExecOptions) {
  if (typeof command !== "string" || !command.trim() || Buffer.byteLength(command) > 32768) throw new Error("Invalid shell command");
  validate(options.timeoutMs ?? TOOL_TIMEOUT_DEFAULT_MS, 1, TOOL_TIMEOUT_MAX_MS, "timeoutMs");
  validate(options.maxBufferBytes ?? 16384, 128, 65536, "maxBufferBytes");
}

const cancelledBeforeLaunch = (command: string): ShellExecResult => ({ command, stdout: "", stderr: "Execution cancelled before launch", exitCode: 130,
  durationMs: 0, timedOut: false, cancelled: true, truncated: false });

export async function executeShell(command: string, options: ShellExecOptions = {}): Promise<ShellExecResult> {
  assertShellRequest(command, options);
  if (options.signal?.aborted) return cancelledBeforeLaunch(command);
  const os = await detectOs();
  const rewritten = rewritePowerShellAndChain(os.platform, os.defaultShell, command);
  if (rewritten) return runRewritten(os, rewritten, command, options);
  const pitfall = findShellPitfall(os.platform, os.defaultShell, command);
  if (pitfall) return pitfallResult(os.defaultShell, command, pitfall);
  return finalizeShellResult({ ...(await spawnShell(os.defaultShell, shellArgs(os.platform, command), command, options)), shell: os.defaultShell });
}

/** A PowerShell 5.1 `&&` chain, run as stop-on-failure steps, with a note on how to write it next time. */
async function runRewritten(os: { readonly platform: string; readonly defaultShell: string }, rewritten: string, command: string, options: ShellExecOptions) {
  const result = finalizeShellResult({ ...(await spawnShell(os.defaultShell, shellArgs(os.platform, rewritten), command, options)), shell: os.defaultShell });
  const note = "'&&' was run as PowerShell 5.1 stop-on-failure steps (next time use '; if (-not $?) { exit 1 }; ').";
  return { ...result, suggestion: result.suggestion ? `${note} ${result.suggestion}` : note };
}
/**
 * Runs the command dot-sourced, i.e. in script scope (variables persist; no `& { }` child scope; no global Stop that
 * kills scripts on native stderr). Failure is decided from the whole command, not only its last statement (`$?` alone
 * reports `Remove-Item missing; Write-Output ok` as success):
 *  - a cmdlet error actually written to the error stream (not ones silenced with -ErrorAction or handled by try/catch);
 *  - a non-zero native exit code;
 *  - an uncaught terminating error.
 * Native stderr text (warnings, progress) is passed through to stderr and is not a failure by itself.
 */
export function powerShellScript(command: string) {
  return `$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
$global:LASTEXITCODE = $null
$viperErrors = 0
. {
${command}
} 2>&1 | ForEach-Object {
  if ($_ -is [System.Management.Automation.ErrorRecord]) {
    if ($_.FullyQualifiedErrorId -notlike 'NativeCommandError*') { $viperErrors++ ; [Console]::Error.WriteLine(($_ | Out-String).TrimEnd()) }
    else { [Console]::Error.WriteLine($_.Exception.Message) }
  } else { $_ }
}
$viperSucceeded = $?
if ($LASTEXITCODE -ne $null -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
if (-not $viperSucceeded -or $viperErrors -gt 0) { exit 1 }
exit 0`;
}
const PROGRESS_LINE_RE = /^\s*(?:\d{1,3}%|\[[=>#\s-]{3,}\]|(?:Downloading|Extracting|Resolving|Fetching|Unpacking|Compiling|Building)\b)/i;
const IMPORTANT_LINE_RE = /\b(?:error|fail(?:ed)?|exception|fatal|panic|traceback|warn(?:ing)?)\b/i;

const isProgress = (line: string) => PROGRESS_LINE_RE.test(line) && !IMPORTANT_LINE_RE.test(line);
const looksLikeJson = (text: string) => { const head = text.trimStart(); return head.startsWith("{") || head.startsWith("["); };

/** Index just after the run of lines, starting at `start`, that all satisfy `same`. */
function runEnd(lines: readonly string[], start: number, same: (line: string) => boolean): number {
  let j = start + 1;
  while (j < lines.length && same(lines[j]!)) j++;
  return j;
}

/** What replaces the lines at `i`: a collapsed progress block (5+ lines), a repeated line (3+ copies), or the line itself. */
function collapseAt(lines: readonly string[], i: number): { readonly text: string; readonly next: number } {
  const line = lines[i]!;
  if (isProgress(line)) {
    const j = runEnd(lines, i, isProgress);
    if (j - i >= 5) return { text: `[... ${j - i} progress lines collapsed ...]`, next: j };
  }
  const j = runEnd(lines, i, other => other === line);
  if (j - i >= 3 && line.trim().length > 0) return { text: `${line} (x${j - i})`, next: j };
  return { text: line, next: i + 1 };
}

/** Collapses noisy repeated/progress lines in large non-JSON shell output to save context tokens. */
export function compressShellOutput(text: string): string {
  if (text.length <= 2048 || looksLikeJson(text)) return text;
  const lines = text.split(/\r?\n/);
  if (lines.length <= 40) return text;
  const out: string[] = [];
  for (let i = 0; i < lines.length;) {
    const step = collapseAt(lines, i);
    out.push(step.text);
    i = step.next;
  }
  const compressed = out.join("\n");
  return compressed.length < text.length ? compressed : text;
}

function finalizeShellResult(result: ShellExecResult): ShellExecResult {
  if (!isCompactShellOutputEnabled()) return addHint(result);
  const stdout = compressShellOutput(result.stdout);
  const stderr = compressShellOutput(result.stderr);
  const withOutput = stdout === result.stdout && stderr === result.stderr ? result : { ...result, stdout, stderr };
  return addHint(withOutput);
}

function addHint(result: ShellExecResult): ShellExecResult {
  const suggestion = shellHint(process.platform, result.exitCode, result.stderr, result.command);
  return suggestion ? { ...result, suggestion } : result;
}
function validate(value: number, minimum: number, maximum: number, name: string) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`Invalid ${name}`);
}
export function executeProgram(executable: string, args: readonly string[], options: ShellExecOptions = {}) {
  validate(options.timeoutMs ?? TOOL_TIMEOUT_DEFAULT_MS, 1, TOOL_TIMEOUT_MAX_MS, "timeoutMs");
  validate(options.maxBufferBytes ?? 16384, 128, 65536, "maxBufferBytes");
  if (options.signal?.aborted) return Promise.resolve({ command: executable, stdout: "", stderr: "Cancelled", exitCode: 130,
    durationMs: 0, timedOut: false, cancelled: true, truncated: false });
  return spawnShell(executable, args, executable, options);
}
