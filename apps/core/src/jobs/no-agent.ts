import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type TriggerCondition = "non_empty_stdout" | "non_zero_exit" | "always";

export interface NoAgentCheckSpec {
  readonly binary: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly triggerWhen?: TriggerCondition;
}

export interface NoAgentCheckResult {
  readonly triggered: boolean;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
}

/**
 * Executes a scheduled script/check with 0 LLM tokens ("No-Agent Mode").
 * Only signals `triggered: true` when the configured output or exit condition matches,
 * allowing callers to skip waking up the AI model when nothing changed.
 */
export async function runNoAgentCheck(spec: NoAgentCheckSpec): Promise<NoAgentCheckResult> {
  const started = Date.now();
  const condition = spec.triggerWhen ?? "non_empty_stdout";
  const timeout = spec.timeoutMs ?? 30_000;

  let exitCode = 0;
  let stdout = "";
  let stderr = "";

  try {
    const out = await execFileAsync(spec.binary, [...spec.args], {
      cwd: spec.cwd,
      timeout,
      maxBuffer: 1024 * 1024,
    });
    stdout = out.stdout.trim();
    stderr = out.stderr.trim();
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string };
    exitCode = typeof e.code === "number" ? e.code : 1;
    stdout = (e.stdout ?? "").trim();
    stderr = (e.stderr ?? "").trim();
  }

  const triggered =
    condition === "always"
      ? true
      : condition === "non_zero_exit"
        ? exitCode !== 0
        : stdout.length > 0;

  return {
    triggered,
    exitCode,
    stdout,
    stderr,
    durationMs: Date.now() - started,
  };
}
