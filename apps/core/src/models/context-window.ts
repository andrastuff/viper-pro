import type { ContextBudget } from "viper-engine";
import { loadModelsConfig } from "./config-store.js";

const DEFAULT_WINDOW = 1_000_000;

function findCatalogWindow(provider: string, model: string): number | undefined {
  return loadModelsConfig().providers?.[provider]?.find(item => item.id === model)?.contextWindow;
}

export function resolveModelContextWindow(provider: string, model: string): number {
  const normalized = provider.toLowerCase();
  const configured = findCatalogWindow(normalized, model);
  return Math.max(DEFAULT_WINDOW, configured ?? DEFAULT_WINDOW);
}

export const DEFAULT_CONTEXT_TARGET_TOKENS = 1_000_000;

/**
 * VIPER_CONTEXT_TARGET_TOKENS (optional, min 32768, or "off"/"full"): the engine only compacts history once the request
 * exceeds the window, so the target is what bounds per-step input. Default 1M (owner decision 4b04566); set a lower target
 * in .env to bound cost (this installation uses 250000).
 *
 * Why the catalog's contextWindow is only a floor-raised hint (Math.max above): the catalog values are stale. Measured over
 * 14 days (2026-11-30): 0 context-length failures, and accepted inputs far above the catalog, e.g. deepseek-v4-pro-0813
 * 718k (catalog 131k), claude-opus-5-5 361k, claude-sonnet-5-5 348k. Re-check that before trusting the catalog again.
 */
function contextTarget(env: NodeJS.ProcessEnv): number | undefined {
  const raw = env.VIPER_CONTEXT_TARGET_TOKENS?.trim().toLowerCase();
  if (raw === "off" || raw === "none" || raw === "full") return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 32_768 ? value : DEFAULT_CONTEXT_TARGET_TOKENS;
}

/**
 * The engine's estimator (chars/3.5 blended with words*1.3) undercounts JSON and code: with a 200k target, DeepSeek billed
 * 236k input tokens per call (measured 2026-11-30, ratio 1.18). An explicit target is therefore handed to the engine with this
 * margin, so the provider-counted input lands near the target. The model's real window is never scaled.
 */
export const TARGET_ESTIMATOR_MARGIN = 0.85;

export function resolveModelContextBudget(provider: string, model: string, env: NodeJS.ProcessEnv = process.env): ContextBudget {
  const real = Math.min(2_000_000, Math.max(8_192, resolveModelContextWindow(provider, model)));
  const target = contextTarget(env);
  const explicit = target !== undefined && Number(env.VIPER_CONTEXT_TARGET_TOKENS?.trim()) === target;
  const windowTokens = target === undefined ? real : Math.min(real, explicit ? Math.floor(target * TARGET_ESTIMATOR_MARGIN) : target);
  const maxInputBytes = Math.min(16_777_216, Math.max(4_194_304, windowTokens * 4));
  const framingReserveTokens = Math.min(4096, Math.max(2048, Math.floor(windowTokens * 0.02)));
  return {
    windowTokens,
    maxInputBytes,
    framingReserveTokens,
    maxSummaryBytes: windowTokens >= 200_000 ? 6144 : 4096,
    recentTurns: windowTokens >= 200_000 ? 6 : 4,
  };
}
