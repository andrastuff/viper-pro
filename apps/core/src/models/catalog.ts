export interface ModelInfo {
  readonly id: string;
  readonly name: string;
  readonly badge?: string;
  readonly description: string;
}

export interface ProviderInfo {
  readonly id: Provider;
  readonly name: string;
  readonly enabled: boolean;
  readonly disabledReason?: string;
  readonly customModel?: boolean;
  readonly requiresApiKey?: boolean;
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
  };
  readonly providers: readonly ProviderInfo[];
  readonly efforts: readonly EffortInfo[];
}

const DEFAULT_MODELS: Record<Exclude<Provider, "ollama">, readonly ModelInfo[]> = {
  anthropic: [
    { id: "claude-sonnet-5-5", name: "Claude 3.7 Sonnet", badge: "Recommended", description: "Model Claude tercanggih untuk coding, penalaran, dan analisis (Claude Pro)" },
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", badge: "Flagship", description: "Penalaran mendalam untuk masalah kompleks & arsitektur" },
    { id: "claude-haiku-5-5", name: "Claude 3.5 Haiku", badge: "Fast", description: "Kecepatan tinggi, hemat token, dan responsif" },
    { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet", badge: "Popular", description: "Model Claude 3.5 Sonnet stabil dan serbaguna" },
    { id: "claude-3-opus-20240229", name: "Claude 3 Opus", badge: "Deep", description: "Penalaran dan analisis dokumen panjang" },
    { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", badge: "Fast", description: "Hemat token dan efisien untuk tugas terarah" },
  ],
  gemini: [
    { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash", badge: "Next-Gen", description: "Performa tinggi, sangat responsif, dan multimodal mutakhir" },
    { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", badge: "Recommended", description: "Sangat stabil, cepat, dan hemat kuota" },
    { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite", badge: "Fast", description: "Latensi rendah dan keandalan tinggi" },
  ],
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

function staticProviders(
  keys: { readonly anthropic: boolean; readonly gemini: boolean; readonly openai: boolean; readonly qwen: boolean },
  dynamic: Partial<Record<Provider, readonly ModelInfo[]>> = {},
): ProviderInfo[] {
  return [
    {
      id: "anthropic", name: "Anthropic Claude", enabled: keys.anthropic,
      ...(!keys.anthropic ? { disabledReason: "Langganan Claude Pro belum terhubung atau ANTHROPIC_API_KEY belum dikonfigurasi" } : {}),
      models: providerModels("anthropic", dynamic),
    },
    {
      id: "gemini", name: "Google Gemini", enabled: keys.gemini,
      ...(!keys.gemini ? { disabledReason: "GEMINI_API_KEY belum dikonfigurasi di .env" } : {}),
      models: providerModels("gemini", dynamic),
    },
    {
      id: "openai", name: "OpenAI", customModel: false, enabled: keys.openai,
      ...(!keys.openai ? { disabledReason: "OPENAI_API_KEY belum dikonfigurasi di .env" } : {}),
      models: providerModels("openai", dynamic),
    },
    {
      id: "qwen", name: "Qwen · DashScope", enabled: keys.qwen, customModel: false,
      ...(!keys.qwen ? { disabledReason: "DASHSCOPE_API_KEY belum dikonfigurasi" } : {}),
      models: providerModels("qwen", dynamic),
    },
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
  const dynamicMap: Partial<Record<Provider, readonly ModelInfo[]>> = Array.isArray(dynamicInput) || !dynamicInput
    ? {}
    : (dynamicInput as Partial<Record<Provider, readonly ModelInfo[]>>);
  const ollamaList = Array.isArray(dynamicInput) ? dynamicInput : (dynamicMap.ollama ?? null);
  return {
    current: { provider: currentProvider, model: currentModel, effort: currentEffort },
    providers: [...staticProviders(keys, dynamicMap), ollamaProvider(ollamaList)],
    efforts: EFFORTS,
  };
}
import { PROVIDERS, type Provider } from "./providers.js";

