import type { ContextBudget } from "viper-engine";
import { loadModelsConfig } from "./config-store.js";
import STANDARD_MODELS from "./standard-models.json" with { type: "json" };
import { compactionCalibrationEnabled, contextCalibration } from "./context-calibration.js";

const DEFAULT_WINDOW = 1_000_000;

/** The installation's models config first; the built-in catalog when that entry has no window (it used to be ignored). */
function findCatalogWindow(provider: string, model: string): number | undefined {
  const configured = loadModelsConfig().providers?.[provider]?.find(item => item.id === model)?.contextWindow;
  if (configured !== undefined) return configured;
  const builtIn = (STANDARD_MODELS as Record<string, readonly { id: string; contextWindow?: number }[] | undefined>)[provider];
  return builtIn?.find(item => item.id === model)?.contextWindow;
}

export function resolveModelContextWindow(provider: string, model: string): number {
  return findCatalogWindow(provider.toLowerCase(), model) ?? DEFAULT_WINDOW;
}

const COMPACTION_TARGET = 120_000;
const RECALL_CANARY_TARGET = 100_000;
const RECALL_CANARY_BYTES = 2048;
const CALIBRATED_INPUT_CEILING = 140_000;
const ASSUMED_OUTPUT_RESERVE = 20_480;
const TARGET_ESTIMATOR_MARGIN = 0.85;

/**
 * Real input tokens at which compaction should aim once the estimator is calibrated. With VIPER_COMPACTION_CALIBRATION on it can be
 * lowered with VIPER_CALIBRATED_INPUT_CEILING (60k..400k); the target never exceeds the uncalibrated soft target, so a higher value only
 * restores that cap.
 */
function calibratedInputCeiling(env: Readonly<Record<string, string | undefined>> = process.env): number {
  if (!compactionCalibrationEnabled(env)) return CALIBRATED_INPUT_CEILING;
  const configured = Number(env.VIPER_CALIBRATED_INPUT_CEILING?.trim());
  return Number.isFinite(configured) && configured >= 60_000 && configured <= 400_000 ? Math.floor(configured) : CALIBRATED_INPUT_CEILING;
}

function recallCanaryEnabled(provider: string, model: string, env: Readonly<Record<string, string | undefined>>): boolean {
  // The canary is pinned to the tested binding, but profiles use a dated snapshot id (`deepseek-v4.1-flash-1017`), so
  // an exact comparison would close the gate for a future profile that names the same tested family. Only a prefix match
  // is safe here: this is a canary, not a capability check. Note that recallCalls=0 in the compaction benchmark does NOT
  // come from this gate — `--arm pure` sets VIPER_CONVERSATION_HISTORY_ENABLED=false, which unpins the conversation tools
  // entirely. A recall measurement only means something on `--arm recall`.
  const binding = model.toLowerCase().startsWith('deepseek-v4.1-flash');
  return provider.toLowerCase() === "qwen" && binding
    && /^(1|true|on|yes)$/i.test(env.VIPER_TOOL_RECALL_CANARY?.trim() ?? "");
}

/**
 * Diagnostic override for compaction benchmarks only (PLAN-KOMPAKSI §8, Fase 0): forces compaction on fixtures whose peak context
 * stays below the production target. Unset, or outside 8k..1M, it changes nothing.
 */
function evalCompactAt(env: Readonly<Record<string, string | undefined>>): number | undefined {
  const raw = env.VIPER_EVAL_COMPACT_AT_TOKENS?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isSafeInteger(value) && value >= 8_192 && value <= 1_000_000 ? value : undefined;
}

const enabled = (value: string | undefined) => /^(1|true|on|yes)$/i.test(value?.trim() ?? "");

/**
 * PLAN-KOMPAKSI §8 candidates, all OFF unless set: VIPER_CONTEXT_ASSISTANT_NOTES (1B), VIPER_CONTEXT_SUMMARY_ANCHORS (1C),
 * VIPER_CONTEXT_SUMMARY_FACTS (1D, v4: v3 plus inline quantities and code symbols).
 * They need an engine pack that knows these budget keys. (1A, VIPER_CONTEXT_TOOL_FACTS, was removed: no measured gain;
 * 1E, VIPER_CONTEXT_SUMMARY_LABELS (v5 labelled facts), was closed: recall already answers the question, so v5 never
 * beat v4 on retention and only added modules and tests.)
 */
function contextCandidates(env: Readonly<Record<string, string | undefined>>): Partial<ContextBudget> {
  return {
    ...(enabled(env.VIPER_CONTEXT_ASSISTANT_NOTES) ? { intraTurnAssistantNotes: true } : {}),
    ...(enabled(env.VIPER_CONTEXT_SUMMARY_ANCHORS) ? { historySummaryAnchors: true } : {}),
    ...(enabled(env.VIPER_CONTEXT_SUMMARY_FACTS) ? { historySummaryFacts: true } : {}),
  } as Partial<ContextBudget>;
}

/** Pin an inexpensive compaction target for the run, while leaving room for indivisible input up to the model limit. */
export function resolveModelContextBudget(provider: string, model: string, env: Readonly<Record<string, string | undefined>> = process.env): ContextBudget {
  const windowTokens = Math.min(2_000_000, Math.max(8_192, resolveModelContextWindow(provider, model)));
  const maxInputBytes = Math.min(16_777_216, Math.max(4_194_304, windowTokens * 4));
  const framingReserveTokens = Math.min(4096, Math.max(2048, Math.floor(windowTokens * 0.02)));
  const margin = contextCalibration.margin(provider, model, TARGET_ESTIMATOR_MARGIN);
  const canary = recallCanaryEnabled(provider, model, env);
  const softTarget = Math.floor(COMPACTION_TARGET * TARGET_ESTIMATOR_MARGIN);
  const calibratedSoft = Math.floor(calibratedInputCeiling(env) * margin) + Math.min(ASSUMED_OUTPUT_RESERVE, Math.floor(windowTokens * 0.2));
  const windowCap = Math.floor(windowTokens * margin);
  const forced = evalCompactAt(env);
  const compactAtTokens = Math.max(framingReserveTokens + 1, Math.min(windowCap, forced ?? Math.min(softTarget, calibratedSoft)));
  return {
    windowTokens, compactAtTokens,
    maxInputBytes,
    framingReserveTokens,
    maxSummaryBytes: windowTokens >= 200_000 ? 6144 : 4096,
    recentTurns: windowTokens >= 200_000 ? 6 : 4,
    ...contextCandidates(env),
    ...(canary ? { toolRecallBytes: RECALL_CANARY_BYTES,
      toolRecallCompactAtTokens: Math.min(compactAtTokens, Math.floor(RECALL_CANARY_TARGET * TARGET_ESTIMATOR_MARGIN)) } : {}),
  };
}
