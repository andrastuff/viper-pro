import type { CustomModelItem } from "./config-store.js";
import { validModelId } from "./providers.js";
import STANDARD_MODELS from "./standard-models.json" with { type: "json" };

const EXCLUDED_EXACT = /^(auto|decision-model|tongyi-tingwu-slp|ccai-pro)$/i;
const EXCLUDED_SEGMENT = /(^|[-/])(image|video|audio|tts|asr|realtime|livetranslate|s2s|embedding|ocr|mt|wan\d)(?=$|[-/.\d])/i;
const DATED_SUFFIX = /^(.*)-20\d{2}-\d{2}-\d{2}$/;

const STANDARD_BY_ID = new Map(STANDARD_MODELS.qwen.map((item) => [item.id, item]));

const PREFERRED_QWEN_ORDER = [
  "qwen4-max",
  "qwen3.8-max",
  "qwen3.8-flash",
  "qwen3.7-max",
  "qwen3.7-plus",
  "qwen3.7-flash",
  "qwen3.6-plus",
  "qwen3.6-flash",
  "qwen-max",
  "qwen-plus",
  "qwen-flash",
  "deepseek-v4.1-flash",
  "deepseek-v4-pro",
  "deepseek-v4-pro-0813",
  "glm-5.4",
  "glm-5.3",
  "glm-5.2",
] as const;

const FALLBACK_PROBE_ORDER = [
  "qwen3.8-flash",
  "qwen3.7-plus",
  "qwen3.6-flash",
  "qwen4-max",
  "qwen3.8-max",
  "qwen-plus",
  "qwen-flash",
  "qwen-max",
  "deepseek-v4.1-flash",
] as const;

export function isQwenChatModelId(id: string): boolean {
  return validModelId(id) && !EXCLUDED_EXACT.test(id) && !EXCLUDED_SEGMENT.test(id);
}

function titleCaseToken(token: string): string {
  const lower = token.toLowerCase();
  if (lower === "deepseek") return "DeepSeek";
  if (lower === "glm" || lower === "qwq" || lower === "vl") return lower.toUpperCase();
  if (/^v\d/.test(lower)) return lower.toUpperCase();
  if (/^\d{4}$/.test(lower)) return `(${lower})`;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function formatQwenModelName(id: string): string {
  const known = STANDARD_BY_ID.get(id);
  if (known) return known.name;
  if (id.includes("/")) return id;
  const normalized = id
    .replace(/^qwen(\d(?:\.\d+)?)-/i, "Qwen $1 ")
    .replace(/^qwen-/i, "Qwen ")
    .replace(/^deepseek-/i, "DeepSeek ")
    .replace(/^kimi-/i, "Kimi ");
  return normalized.split(/[- ]+/).filter(Boolean).map(titleCaseToken).join(" ");
}

export function rankQwenModelId(id: string): number {
  const idx = PREFERRED_QWEN_ORDER.indexOf(id as (typeof PREFERRED_QWEN_ORDER)[number]);
  return idx >= 0 ? idx : PREFERRED_QWEN_ORDER.length;
}

export function curateQwenSyncedModels(rawIds: readonly string[]): CustomModelItem[] {
  const chatIds = [...new Set(rawIds.filter(isQwenChatModelId))];
  const idSet = new Set(chatIds);
  const deduped = chatIds.filter((id) => {
    const dated = DATED_SUFFIX.exec(id);
    return !dated || !idSet.has(dated[1] ?? "");
  });
  deduped.sort((a, b) => rankQwenModelId(a) - rankQwenModelId(b) || a.localeCompare(b));
  return deduped.map((id) => {
    const known = STANDARD_BY_ID.get(id);
    return {
      id,
      name: formatQwenModelName(id),
      description: known?.description ?? "Model Qwen · DashScope",
      ...(known?.contextWindow === undefined ? {} : { contextWindow: known.contextWindow }),
    };
  });
}

export function pickPreferredQwenModel(availableIds: readonly string[], requested?: string): string | undefined {
  if (requested && availableIds.includes(requested)) return requested;
  for (const candidate of FALLBACK_PROBE_ORDER) {
    if (availableIds.includes(candidate)) return candidate;
  }
  return availableIds[0];
}
