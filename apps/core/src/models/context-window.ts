import type { ContextBudget } from "viper-engine";
import { loadModelsConfig } from "./config-store.js";
import STANDARD_MODELS from "./standard-models.json" with { type: "json" };
import { contextCalibration, explicitContextTarget } from "./context-calibration.js";

const DEFAULT_WINDOW = 1_000_000;

/** The installation's models config first; the built-in catalog when that entry has no window (it used to be ignored). */
function findCatalogWindow(provider: string, model: string): number | undefined {
  const configured = loadModelsConfig().providers?.[provider]?.find(item => item.id === model)?.contextWindow;
  if (configured !== undefined) return configured;
  const builtIn = (STANDARD_MODELS as Record<string, readonly { id: string; contextWindow?: number }[] | undefined>)[provider];
  return builtIn?.find(item => item.id === model)?.contextWindow;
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
 * The catalog (standard-models.json) was corrected on 2026-11-30 from provider docs: the Claude 5.x family, Qwen 3.7/3.8
 * Flash and DeepSeek V4 are 1M-token models (it said 131k-200k, and 14 days of runs had 0 context-length failures with
 * inputs up to 718k). Math.max above keeps the 1M floor for models the catalog does not describe.
 */
function contextTarget(env: NodeJS.ProcessEnv): number | undefined {
  const raw = env.VIPER_CONTEXT_TARGET_TOKENS?.trim().toLowerCase();
  if (raw === "off" || raw === "none" || raw === "full") return undefined;
  return explicitContextTarget(env) ?? DEFAULT_CONTEXT_TARGET_TOKENS;
}

/**
 * The engine's estimator (chars/3.5 blended with words*1.3) undercounts JSON and code: with a 200k target, DeepSeek billed
 * 236k input tokens per call (measured 2026-11-30, ratio 1.18). Start with this margin for explicit targets, then use
 * the observed provider-to-estimate ratio when it indicates a larger shortfall. The model's real window is never scaled.
 */
export const TARGET_ESTIMATOR_MARGIN = 0.85;

export function resolveModelContextBudget(provider: string, model: string, env: NodeJS.ProcessEnv = process.env): ContextBudget {
  const real = Math.min(2_000_000, Math.max(8_192, resolveModelContextWindow(provider, model)));
  const target = contextTarget(env);
  const margin = explicitContextTarget(env) === undefined ? 1 : contextCalibration.margin(provider, model, TARGET_ESTIMATOR_MARGIN);
  const windowTokens = target === undefined ? real : Math.min(real, Math.floor(target * margin));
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
