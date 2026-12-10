import { loadModelsConfig, mergeProviderModels } from "./config-store.js";
import { resolveModelContextBudget, resolveModelContextWindow } from "./context-window.js";
import { PROVIDERS, type Provider } from "./providers.js";
import type { QuotaStatus, RateLimitInfo } from "./rate-limit-tracker.js";
import STANDARD_MODELS from "./standard-models.json" with { type: "json" };

export type { QuotaStatus, RateLimitInfo };

export interface ModelInfo {
  readonly id: string;
  readonly name: string;
  readonly badge?: string;
  readonly description: string;
  readonly contextWindow?: number;
  readonly isCustom?: boolean;
  readonly rateLimit?: RateLimitInfo;
  readonly quota?: QuotaStatus;
}

export interface ProviderInfo {
  readonly id: Provider;
  readonly name: string;
  readonly enabled: boolean;
  readonly disabledReason?: string;
  readonly customModel?: boolean;
  readonly requiresApiKey?: boolean;
  readonly rateLimit?: RateLimitInfo;
  readonly quota?: QuotaStatus;
  readonly models: readonly ModelInfo[];
}

export interface EffortInfo {
  readonly id: "low" | "medium" | "high";
  readonly name: string;
  readonly description: string;
}

export interface ModelCatalog {
  readonly current: {
    readonly provider: Provider;
    readonly model: string;
    readonly effort: "low" | "medium" | "high";
    readonly contextWindow?: number;
    readonly targetWindow?: number;
  };
  readonly providers: readonly ProviderInfo[];
  readonly efforts: readonly EffortInfo[];
}

const DEFAULT_MODELS: Record<Exclude<Provider, "ollama">, readonly ModelInfo[]> = {
  anthropic: [
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", badge: "Recommended", description: "Model Claude tercanggih untuk coding, penalaran, dan analisis (Claude Pro)" },
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", badge: "Flagship", description: "Penalaran mendalam untuk masalah kompleks & arsitektur" },
    { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", badge: "Fast", description: "Kecepatan tinggi, hemat token, dan responsif" },
    { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet", badge: "Popular", description: "Model Claude 3.5 Sonnet stabil dan serbaguna" },
    { id: "claude-3-opus-20240229", name: "Claude 3 Opus", badge: "Deep", description: "Penalaran dan analisis dokumen panjang" },
    { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", badge: "Fast", description: "Hemat token dan efisien untuk tugas terarah" },
  ],
  gemini: [
    { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash", badge: "Next-Gen", description: "Performa tinggi, sangat responsif, dan multimodal mutakhir" },
    { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", badge: "Recommended", description: "Sangat stabil, cepat, dan hemat kuota" },
    { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite", badge: "Fast", description: "Latensi rendah dan keandalan tinggi" },
  ],
  antigravity: [],
  chatgpt: [],
  openai: [
    { id: "gpt-4o", name: "GPT-4o", badge: "Flagship", description: "Model serbaguna untuk teks dan penalaran" },
    { id: "gpt-4o-mini", name: "GPT-4o Mini", badge: "Lightweight", description: "Cepat dan hemat biaya untuk tugas standar" },
    { id: "o1", name: "o1", badge: "Reasoning", description: "Penalaran matematika dan logika mendalam" },
  ],
  qwen: [
    { id: "qwen-plus", name: "Qwen Plus", description: "Model Qwen serbaguna dengan tool calling" },
    { id: "qwen-flash", name: "Qwen Flash", description: "Model Qwen untuk respons cepat" },
    { id: "qwen-max", name: "Qwen Max", description: "Model Qwen untuk tugas yang lebih kompleks" },
  ],
};

function providerModels(id: Exclude<Provider, "ollama">, dynamic: Partial<Record<Provider, readonly ModelInfo[]>>): readonly ModelInfo[] {
  const custom = dynamic[id];
  return custom && custom.length > 0 ? custom : DEFAULT_MODELS[id];
}

function apiProviderEntry(
  id: "anthropic" | "gemini" | "openai" | "qwen",
  name: string,
  enabled: boolean,
  disabledReason: string,
  dynamic: Partial<Record<Provider, readonly ModelInfo[]>>,
  fallback: readonly ModelInfo[],
): ProviderInfo {
  const live = dynamic[id];
  return {
    id,
    name,
    enabled,
    customModel: false,
    ...(enabled ? {} : { disabledReason }),
    models: live && live.length > 0 ? live : fallback,
  };
}

function staticProviders(
  keys: { readonly anthropic: boolean; readonly gemini: boolean; readonly openai: boolean; readonly qwen: boolean },
  dynamic: Partial<Record<Provider, readonly ModelInfo[]>> = {},
): ProviderInfo[] {
  return [
    apiProviderEntry("anthropic", "Anthropic Claude", keys.anthropic, "ANTHROPIC_API_KEY belum dikonfigurasi di .env", dynamic, STANDARD_MODELS.anthropic),
    apiProviderEntry("gemini", "Google Gemini", keys.gemini, "GEMINI_API_KEY belum dikonfigurasi di .env", dynamic, STANDARD_MODELS.gemini),
    { id: "antigravity", name: "Antigravity · Google AI Pro", enabled: false, customModel: true,
      requiresApiKey: false, disabledReason: "Hubungkan akun Antigravity terlebih dahulu", models: [] },
    { id: "chatgpt", name: "ChatGPT plan", enabled: false, customModel: true,
      requiresApiKey: false, disabledReason: "Hubungkan akun ChatGPT terlebih dahulu", models: [] },
    apiProviderEntry("openai", "OpenAI", keys.openai, "OPENAI_API_KEY belum dikonfigurasi di .env", dynamic, STANDARD_MODELS.openai),
    apiProviderEntry("qwen", "Qwen · DashScope", keys.qwen, "DASHSCOPE_API_KEY belum dikonfigurasi", dynamic, STANDARD_MODELS.qwen),
  ];
}

function ollamaProvider(ollamaModels: readonly ModelInfo[] | readonly string[] | null): ProviderInfo {
  const hasModels = Boolean(ollamaModels?.length);
  const disabledReason = !hasModels ? (ollamaModels === null ? "Server Ollama belum terhubung" : "Belum ada model Ollama yang terpasang") : undefined;
  const models: readonly ModelInfo[] = (ollamaModels ?? []).map((item) =>
    typeof item === "string" ? { id: item, name: item, description: "Model yang tersedia di Ollama" } : item,
  );
  return {
    id: "ollama", name: "Ollama · Local", enabled: hasModels, customModel: false, requiresApiKey: false,
    ...(disabledReason ? { disabledReason } : {}),
    models,
  };
}

const EFFORTS: readonly EffortInfo[] = [
  { id: "low", name: "Low", description: "Eksekusi cepat, CoT minimal" },
  { id: "medium", name: "Medium", description: "Keseimbangan kecepatan & perencanaan" },
  { id: "high", name: "High", description: "Eksplorasi mendalam & penalaran komprehensif" },
];

export type CatalogDynamicInput = Partial<Record<Provider, readonly ModelInfo[]>> | readonly string[] | null;

function splitDynamicInput(dynamicInput: CatalogDynamicInput) {
  if (Array.isArray(dynamicInput)) {
    return { dynamicMap: {} as Partial<Record<Provider, readonly ModelInfo[]>>, ollama: dynamicInput as readonly string[] };
  }
  const dynamicMap = (dynamicInput ?? {}) as Partial<Record<Provider, readonly ModelInfo[]>>;
  const ollama = dynamicMap.ollama?.map(model => model.id) ?? null;
  return { dynamicMap, ollama };
}

function buildProviderEntry(
  provider: ProviderInfo,
  rawCustom: readonly import("./config-store.js").CustomModelItem[] | undefined,
  liveModels: readonly ModelInfo[] | undefined,
): ProviderInfo {
  const liveIds = liveModels?.length ? new Set(liveModels.map(model => model.id)) : null;
  const customModels = liveIds && provider.id !== "ollama" ? rawCustom?.filter(model => liveIds.has(model.id)) : rawCustom;
  const models = mergeProviderModels(provider.models, customModels).map((model) => ({
    ...model,
    contextWindow: resolveModelContextWindow(provider.id, model.id),
  }));
  return { ...provider, customModel: PROVIDERS[provider.id].customModel, models };
}

export function getProviderCatalog(
  currentProvider: Provider,
  currentModel: string,
  currentEffort: "low" | "medium" | "high",
  dynamicInput: CatalogDynamicInput = null,
): ModelCatalog {
  const keys = {
    anthropic: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
    qwen: Boolean(process.env.DASHSCOPE_API_KEY?.trim()),
  };
  const config = loadModelsConfig();
  const { dynamicMap, ollama } = splitDynamicInput(dynamicInput);
  const rawProviders = [...staticProviders(keys, dynamicMap), ollamaProvider(ollama)];
  const providers = rawProviders.map((provider) => buildProviderEntry(provider, config.providers?.[provider.id], dynamicMap[provider.id]));
  return {
    current: {
      provider: currentProvider,
      model: currentModel,
      effort: currentEffort,
      contextWindow: resolveModelContextWindow(currentProvider, currentModel),
      targetWindow: resolveModelContextBudget(currentProvider, currentModel).windowTokens,
    },
    providers,
    efforts: EFFORTS,
  };
}

/** Strips unconfigured fallback model lists from API-key providers so UI never offers dead models before key/OAuth setup. */
export function hideUnconfiguredModels(catalog: ModelCatalog): ModelCatalog {
  return {
    ...catalog,
    providers: catalog.providers.map((provider) =>
      provider.enabled || provider.requiresApiKey === false ? provider : { ...provider, models: [] },
    ),
  };
}
