import { baseToolName, type ToolStepRecord } from "../thrashing-guard.js";
import { overlappingReadStats } from "../read-loop.js";
import type { AnomalyKind, AnomalySeverity } from "./ledger.js";

/**
 * Signals that something is wrong with Viper itself, not with the user's task. Pure functions of what one model call
 * returned and of the history the run sends; thresholds come from what was measured on 2026-11-29/30 (316-read loop,
 * ~120k-token cache rewrites, 401 model errors).
 */
export interface Finding { readonly kind: AnomalyKind; readonly key: string; readonly severity: AnomalySeverity; readonly summary: string }

export interface CallUsage { readonly inputTokens?: number | null; readonly cacheReadTokens?: number | null; readonly cacheWriteTokens?: number | null }

export const CACHE_REWRITE_TOKENS = 50_000;
/** Cost-weighted (effective) input per run: a long, well-cached run is healthy; uncached or rewritten context is not. */
export const RUN_INPUT_ALERT_TOKENS = 1_000_000;
export const TOOL_FAILURE_STREAK = 4;
export const READ_LOOP_ALERT = 6;

const kilo = (value: number) => `${Math.round(value / 1000)} ribu`;

const CANCELLED_ERROR = /^(?:cancelled|aborted|user_cancelled)$/i;

export function modelFailure(code: string): Finding | undefined {
  if (CANCELLED_ERROR.test(code.trim())) return undefined;
  const auth = /auth|401|permission|credential/i.test(code);
  return { kind: "model_error", key: `model_error:${code}`, severity: auth ? "critical" : "warn",
    summary: auth ? `Model menolak autentikasi (${code}): kunci/login provider tidak valid atau kedaluwarsa.`
      : `Panggilan model gagal (${code}).` };
}

/** A call after the first that wrote most of its prompt to the cache again: something early in the request changed. */
export function cacheRewrite(callIndex: number, usage: CallUsage): Finding | undefined {
  const input = usage.inputTokens ?? 0, read = usage.cacheReadTokens ?? 0, write = usage.cacheWriteTokens ?? 0;
  if (callIndex === 0 || write < CACHE_REWRITE_TOKENS || read >= input / 2) return undefined;
  return { kind: "token_leak", key: "cache_rewrite", severity: "warn",
    summary: `Cache prompt ditulis ulang ${kilo(write)} token di tengah run (hanya ${kilo(read)} terbaca); lihat viper_prompt_prefix_break di core.log.` };
}

/**
 * Input weighted by provider price: cache reads cost ~10%, cache writes ~125%, the rest 100%. Raw input counted cache
 * reads in full, so every long run with a 95% hit ratio crossed 3M and was flagged as a leak (2026-12-05, 3 false alarms).
 */
export function effectiveInput(usage: CallUsage): number {
  const input = usage.inputTokens ?? 0, read = usage.cacheReadTokens ?? 0, write = usage.cacheWriteTokens ?? 0;
  return Math.max(0, input - read - write) + read * 0.1 + write * 1.25;
}

export function runBurn(totalEffective: number, previousTotal: number): Finding | undefined {
  if (totalEffective < RUN_INPUT_ALERT_TOKENS || previousTotal >= RUN_INPUT_ALERT_TOKENS) return undefined;
  return { kind: "token_leak", key: "run_burn", severity: "warn",
    summary: `Run ini sudah memakai ${kilo(totalEffective)} token input efektif (cache read 10%, tulis 125%); periksa pengulangan, cache yang sering ditulis ulang, atau konteks yang terlalu besar.` };
}

const CHECK_COMMAND = /\b(typecheck|tsc|vitest|jest|pytest|eslint|node\s+.*--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|check|verify|typecheck|lint|build)|cargo\s+test|go\s+test|dotnet\s+test)\b/i;

/** A failing test or check is a result of the work (TDD, fixing), not a sign that Viper itself is unwell. */
export function isCheckStep(step: ToolStepRecord): boolean {
  const name = baseToolName(step.call.name);
  if (name === "os_project_check") return true;
  return (name === "os_shell_exec" || name === "sandbox_exec") && CHECK_COMMAND.test(String((step.call.arguments as Record<string, unknown>).command ?? ""));
}

/** TOOL_FAILURE_STREAK failed tool results (tests and checks excluded) in the last 10 steps of the history. */
export function toolFailures(steps: readonly ToolStepRecord[]): Finding | undefined {
  const failed = steps.slice(-10).filter(step => !step.logicalOk && !isCheckStep(step));
  if (failed.length < TOOL_FAILURE_STREAK) return undefined;
  const names = [...new Set(failed.map(step => baseToolName(step.call.name)))].slice(0, 3).join(", ");
  const first = failed.at(-1)!.text.replace(/\s+/g, " ").slice(0, 140);
  return { kind: "tool_error", key: `tool_error:${names}`, severity: "warn",
    summary: `${failed.length} dari 10 langkah terakhir gagal (${names}). Error terakhir: ${first}` };
}

/** A file range read READ_LOOP_ALERT times without being written: context is being lost or the plan is stuck. */
export function readLoop(steps: readonly ToolStepRecord[]): Finding | undefined {
  const { counts } = overlappingReadStats(steps, { includeOutline: false });
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < READ_LOOP_ALERT) return undefined;
  return { kind: "loop", key: `loop:${top[0]}`, severity: "warn",
    summary: `${top[0]} dibaca ulang ${top[1]}x pada rentang yang sama tanpa diubah: kemungkinan kehilangan konteks atau rencana macet.` };
}
