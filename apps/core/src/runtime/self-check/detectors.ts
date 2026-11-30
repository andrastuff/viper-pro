import { baseToolName, normalizedPath, type ToolStepRecord } from "../thrashing-guard.js";
import type { AnomalyKind, AnomalySeverity } from "./ledger.js";

/**
 * Signals that something is wrong with Viper itself, not with the user's task. Pure functions of what one model call
 * returned and of the history the run sends; thresholds come from what was measured on 2026-11-29/30 (316-read loop,
 * ~120k-token cache rewrites, 401 model errors).
 */
export interface Finding { readonly kind: AnomalyKind; readonly key: string; readonly severity: AnomalySeverity; readonly summary: string }

export interface CallUsage { readonly inputTokens?: number | null; readonly cacheReadTokens?: number | null; readonly cacheWriteTokens?: number | null }

export const CACHE_REWRITE_TOKENS = 50_000;
export const RUN_INPUT_ALERT_TOKENS = 3_000_000;
export const TOOL_FAILURE_STREAK = 4;
export const READ_LOOP_ALERT = 6;

const kilo = (value: number) => `${Math.round(value / 1000)} ribu`;

export function modelFailure(code: string): Finding {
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

export function runBurn(totalInput: number, previousTotal: number): Finding | undefined {
  if (totalInput < RUN_INPUT_ALERT_TOKENS || previousTotal >= RUN_INPUT_ALERT_TOKENS) return undefined;
  return { kind: "token_leak", key: "run_burn", severity: "warn",
    summary: `Run ini sudah mengirim ${kilo(totalInput)} token input; periksa apakah ada pengulangan atau konteks yang terlalu besar.` };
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

/** Reads per file since that file was last written (writes reset the count). */
function readsSinceWrite(steps: readonly ToolStepRecord[]): Map<string, number> {
  const reads = new Map<string, number>();
  for (const step of steps) {
    const file = normalizedPath((step.call.arguments as Record<string, unknown>).path);
    if (!file || !step.logicalOk) continue;
    const name = baseToolName(step.call.name);
    if (name === "os_file_write" || name === "os_file_edit") reads.delete(file);
    else if (name === "os_file_read") reads.set(file, (reads.get(file) ?? 0) + 1);
  }
  return reads;
}

/** A file read READ_LOOP_ALERT times without being written: context is being lost or the plan is stuck. */
export function readLoop(steps: readonly ToolStepRecord[]): Finding | undefined {
  const top = [...readsSinceWrite(steps)].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < READ_LOOP_ALERT) return undefined;
  return { kind: "loop", key: `loop:${top[0]}`, severity: "warn",
    summary: `${top[0]} dibaca ${top[1]}x tanpa diubah: kemungkinan kehilangan konteks atau rencana macet.` };
}
