import { detectOs } from "./detector.js";
import { spawnShell } from "./shell-runner.js";
import { TOOL_TIMEOUT_DEFAULT_MS, TOOL_TIMEOUT_MAX_MS } from "../../config/limits.js";
import type { ShellExecOptions, ShellExecResult } from "./types.js";
import { shellHint } from "./shell-hints.js";

export async function executeShell(command: string, options: ShellExecOptions = {}): Promise<ShellExecResult> {
  if (typeof command !== "string" || !command.trim() || Buffer.byteLength(command) > 32768) throw new Error("Invalid shell command");
  validate(options.timeoutMs ?? TOOL_TIMEOUT_DEFAULT_MS, 1, TOOL_TIMEOUT_MAX_MS, "timeoutMs");
  validate(options.maxBufferBytes ?? 16384, 128, 65536, "maxBufferBytes");
  if (options.signal?.aborted) return { command, stdout: "", stderr: "Execution cancelled before launch", exitCode: 130,
    durationMs: 0, timedOut: false, cancelled: true, truncated: false };
  const os = await detectOs();
  if (os.platform !== "win32") return addHint(await spawnShell(os.defaultShell, ["-c", command], command, options));
  // EncodedCommand avoids nested shell quoting; Stop makes PowerShell cmdlet failures observable.
  const script = `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $OutputEncoding=[Console]::OutputEncoding;
    $ErrorActionPreference='Stop'; try { & { ${command} }; if ($LASTEXITCODE -ne $null) { exit $LASTEXITCODE }; exit 0 }
    catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
  return addHint(await spawnShell(os.defaultShell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], command, options));
}
function addHint(result: ShellExecResult): ShellExecResult {
  const suggestion = shellHint(process.platform, result.exitCode, result.stderr);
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
