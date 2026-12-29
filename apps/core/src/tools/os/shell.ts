import { detectOs } from "./detector.js";
import { spawnShell } from "./shell-runner.js";
import { TOOL_TIMEOUT_DEFAULT_MS, TOOL_TIMEOUT_MAX_MS } from "../../config/limits.js";
import type { ShellExecOptions, ShellExecResult } from "./types.js";
import { existsSync } from "node:fs";
import { missingPathHint, shellHint, timeoutHint } from "./shell-hints.js";
import { findChainReadBypass, findShellPitfall, rewritePowerShellAndChain, type ShellPitfall } from "./shell-guard.js";
import { NOT_EXECUTED, PIPEFAIL, isCheckIntoTail } from "./recovery-evidence.js";
import { isCompactShellOutputEnabled } from "../../runtime/optimization-settings.js";

function shellArgs(platform: string, command: string): string[] {
  if (platform !== "win32") return ["-c", command];
  return ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(powerShellScript(command), "utf16le").toString("base64")];
}

function pitfallResult(shell: string, command: string, pitfall: ShellPitfall): ShellExecResult {
  const refused = { shell, command, stdout: "", stderr: pitfall.stderr, suggestion: pitfall.suggestion,
    exitCode: 2, durationMs: 0, timedOut: false, truncated: false };
  return Object.assign(refused, { [NOT_EXECUTED]: true });
}

function validateShellInput(command: string, options: ShellExecOptions): void {
  if (typeof command !== "string" || !command.trim() || Buffer.byteLength(command) > 32768) {
    throw new Error("Invalid shell command");
  }
  validate(options.timeoutMs ?? TOOL_TIMEOUT_DEFAULT_MS, 1, TOOL_TIMEOUT_MAX_MS, "timeoutMs");
  validate(options.maxBufferBytes ?? 16384, 128, 65536, "maxBufferBytes");
}

/** `npm test | tail` exits 0 while tests fail: pipefail makes the exit status the verdict of the check. */
async function runDirect(platform: string, shell: string, command: string, options: ShellExecOptions): Promise<ShellExecResult> {
  const args = shellArgs(platform, command);
  const pipefail = /(?:^|\/)bash$/.test(shell) && isCheckIntoTail(command);
  const result = finalizeShellResult({ ...(await spawnShell(shell, pipefail ? ["-o", "pipefail", ...args] : args, command, options)), shell });
  return pipefail ? Object.assign(result, { [PIPEFAIL]: true }) : result;
}

export async function executeShell(command: string, options: ShellExecOptions = {}): Promise<ShellExecResult> {
  validateShellInput(command, options);
  if (options.signal?.aborted) return { command, stdout: "", stderr: "Execution cancelled before launch", exitCode: 130,
    durationMs: 0, timedOut: false, cancelled: true, truncated: false };
  const os = await detectOs();
  // The read/listing guard runs before the && rewrite (review 2026-11-30: 'cd src && cat big.log' skipped it), on the
  // whole command and on each part, since patterns such as a bare 'cat file' only match one part.
  const bypass = findChainReadBypass(command);
  if (bypass) return pitfallResult(os.defaultShell, command, bypass);
  const rewritten = rewritePowerShellAndChain(os.platform, os.defaultShell, command);
  if (rewritten) {
    const result = finalizeShellResult({ ...(await spawnShell(os.defaultShell, shellArgs(os.platform, rewritten), command, options)), shell: os.defaultShell });
    const note = "'&&' was run as PowerShell 5.1 stop-on-failure steps (next time write 'a; if ($LASTEXITCODE) { exit $LASTEXITCODE }; b').";
    return { ...result, suggestion: result.suggestion ? `${note} ${result.suggestion}` : note };
  }
  const pitfall = findShellPitfall(os.platform, os.defaultShell, command);
  if (pitfall) return pitfallResult(os.defaultShell, command, pitfall);
  return runDirect(os.platform, os.defaultShell, command, options);
}
/**
 * Runs the command dot-sourced, i.e. in script scope (variables persist; no `& { }` child scope; no global Stop that
 * kills scripts on native stderr). Failure is decided from the whole command, not only its last statement (`$?` alone
 * reports `Remove-Item missing; Write-Output ok` as success):
 *  - a cmdlet error actually written to the error stream (not ones silenced with -ErrorAction or handled by try/catch);
 *  - a non-zero native exit code;
 *  - an uncaught terminating error.
 * Native stderr text (warnings, progress) is passed through to stderr and is not a failure by itself.
 * Select-Object defaults to -Wait: otherwise `node x | Select-Object -First 40` kills node once it has 40 lines and a
 * correct result exits -1 (2026-12-30: 26 of 27 such exits in the history). Cost: an endless stream runs until timeout.
 */
export function powerShellScript(command: string) {
  return `$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
$global:LASTEXITCODE = $null
$PSDefaultParameterValues['Select-Object:Wait'] = $true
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

function isCollapsibleProgressLine(line: string): boolean {
  return PROGRESS_LINE_RE.test(line) && !IMPORTANT_LINE_RE.test(line);
}

function countProgressRun(lines: readonly string[], start: number): number {
  let j = start;
  while (j < lines.length && isCollapsibleProgressLine(lines[j]!)) j++;
  return j - start;
}

function countRepeatedRun(lines: readonly string[], start: number): number {
  const line = lines[start]!;
  let j = start + 1;
  while (j < lines.length && lines[j] === line) j++;
  return j - start;
}

function shouldCompressOutput(text: string, lines: readonly string[]): boolean {
  if (text.length <= 2048 || lines.length <= 40) return false;
  const trimmed = text.trimStart();
  return !trimmed.startsWith("{") && !trimmed.startsWith("[");
}

/** Collapses noisy repeated/progress lines in large non-JSON shell output to save context tokens. */
export function compressShellOutput(text: string): string {
  const lines = text.split(/\r?\n/);
  if (!shouldCompressOutput(text, lines)) return text;
  const out: string[] = [];
  for (let i = 0; i < lines.length;) {
    const progressCount = countProgressRun(lines, i);
    if (progressCount >= 5) { out.push(`[... ${progressCount} progress lines collapsed ...]`); i += progressCount; continue; }
    const repeatCount = countRepeatedRun(lines, i);
    if (repeatCount >= 3 && lines[i]!.trim().length > 0) { out.push(`${lines[i]!} (x${repeatCount})`); i += repeatCount; continue; }
    out.push(lines[i]!);
    i++;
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
  const suggestion = shellHint(process.platform, result.exitCode, result.stderr, result.command)
    ?? timeoutHint(result.timedOut)
    ?? (result.exitCode !== 0 ? missingPathHint(`${result.stderr}\n${result.stdout}`, existsSync) : undefined);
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
