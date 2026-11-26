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
  [/^gpt-(?:4o|4\.1|5)/i, 128_000],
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
  const configured = findCatalogWindow(provider.toLowerCase(), model);
  if (configured !== undefined) return configured;
  const matched = FAMILY_WINDOWS.find(([pattern]) => pattern.test(model));
  return matched ? matched[1] : DEFAULT_WINDOW;
}

export function resolveModelContextBudget(provider: string, model: string): ContextBudget {
  const windowTokens = Math.min(2_000_000, Math.max(8_192, resolveModelContextWindow(provider, model)));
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
