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
 * exceeds the window, so with a 200k-1M window every step resends all earlier turns. Defaulting to 65536 keeps per-step
 * input bounded while preserving recent turns and summaries; setting VIPER_CONTEXT_TARGET_TOKENS in env overrides it.
 */
function contextTarget(env: NodeJS.ProcessEnv): number | undefined {
  const raw = env.VIPER_CONTEXT_TARGET_TOKENS?.trim().toLowerCase();
  if (raw === "off" || raw === "none" || raw === "full") return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 32_768 ? value : DEFAULT_CONTEXT_TARGET_TOKENS;
}

export function resolveModelContextBudget(provider: string, model: string, env: NodeJS.ProcessEnv = process.env): ContextBudget {
  const real = Math.min(2_000_000, Math.max(8_192, resolveModelContextWindow(provider, model)));
  const windowTokens = Math.min(real, contextTarget(env) ?? real);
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
