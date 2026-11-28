import type { ContextBudget } from "viper-engine";
import { loadModelsConfig } from "./config-store.js";
import STANDARD_MODELS from "./standard-models.json" with { type: "json" };

interface CatalogWindowEntry {
  readonly id: string;
  readonly contextWindow?: number;
}

const FAMILY_WINDOWS: readonly [RegExp, number][] = [
  [/image|nano-banana/i, 65_536],
  [/^gemini-/i, 1_000_000],
  [/^claude-/i, 200_000],
  [/^(?:o1|o3|o4)(?:$|-)/i, 200_000],
  [/^gpt-(?:4o|4\.1)/i, 128_000],
  [/^gpt-(?:5|6)/i, 200_000],
  [/^(?:deepseek|qwen3|qwen-plus|qwen-turbo)/i, 131_072],
  [/^qwen-max/i, 65_536],
];

const DEFAULT_WINDOW = 65_536;

function findCatalogWindow(provider: string, model: string): number | undefined {
  const custom = loadModelsConfig().providers?.[provider]?.find(item => item.id === model)?.contextWindow;
  if (custom !== undefined) return custom;
  const group = (STANDARD_MODELS as Record<string, readonly CatalogWindowEntry[] | undefined>)[provider];
  return group?.find(item => item.id === model)?.contextWindow;
}

export function resolveModelContextWindow(provider: string, model: string): number {
  const normalized = provider.toLowerCase();
  const configured = findCatalogWindow(normalized, model);
  if (configured !== undefined) return configured;
  const matched = FAMILY_WINDOWS.find(([pattern]) => pattern.test(model));
  if (matched) return matched[1];
  return normalized === "chatgpt" ? 200_000 : DEFAULT_WINDOW;
}

export const DEFAULT_CONTEXT_TARGET_TOKENS = 65_536;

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
