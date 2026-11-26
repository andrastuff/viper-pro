import { loadModelsConfig, mergeProviderModels } from "./config-store.js";
import { PROVIDERS, type Provider } from "./providers.js";
import STANDARD_MODELS from "./standard-models.json" with { type: "json" };

export interface ModelInfo {
  readonly id: string;
  readonly name: string;
  readonly badge?: string;
  readonly description: string;
  readonly contextWindow?: number;
  readonly isCustom?: boolean;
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

function staticProviders(keys: { readonly anthropic: boolean; readonly gemini: boolean; readonly openai: boolean; readonly qwen: boolean }): ProviderInfo[] {
  return [
    {
      id: "anthropic", name: "Anthropic Claude", enabled: keys.anthropic, customModel: false,
      ...(!keys.anthropic ? { disabledReason: "ANTHROPIC_API_KEY belum dikonfigurasi di .env" } : {}),
      models: STANDARD_MODELS.anthropic,
    },
    {
      id: "gemini", name: "Google Gemini", enabled: keys.gemini, customModel: false,
      ...(!keys.gemini ? { disabledReason: "GEMINI_API_KEY belum dikonfigurasi di .env" } : {}),
      models: STANDARD_MODELS.gemini,
    },
    {
      id: "openai", name: "OpenAI", enabled: keys.openai, customModel: false,
      ...(!keys.openai ? { disabledReason: "OPENAI_API_KEY belum dikonfigurasi di .env" } : {}),
      models: STANDARD_MODELS.openai,
    },
    {
      id: "qwen", name: "Qwen · DashScope", enabled: keys.qwen, customModel: false,
      ...(!keys.qwen ? { disabledReason: "DASHSCOPE_API_KEY belum dikonfigurasi" } : {}),
      models: STANDARD_MODELS.qwen,
    },
  ];
}

function ollamaProvider(ollama: readonly string[] | null): ProviderInfo {
  const hasModels = Boolean(ollama?.length);
  const disabledReason = !hasModels ? (ollama === null ? "Server Ollama belum terhubung" : "Belum ada model Ollama yang terpasang") : undefined;
  return {
    id: "ollama", name: "Ollama · Local", enabled: hasModels, customModel: true, requiresApiKey: false,
    ...(disabledReason ? { disabledReason } : {}),
    models: (ollama ?? []).map((id) => ({ id, name: id, description: "Model yang tersedia di Ollama" })),
  };
}

const EFFORTS: readonly EffortInfo[] = [
  { id: "low", name: "Low", description: "Eksekusi cepat, CoT minimal" },
  { id: "medium", name: "Medium", description: "Keseimbangan kecepatan & perencanaan" },
  { id: "high", name: "High", description: "Eksplorasi mendalam & penalaran komprehensif" },
];

export function getProviderCatalog(
  currentProvider: Provider,
  currentModel: string,
  currentEffort: "low" | "medium" | "high",
  ollama: readonly string[] | null = null,
): ModelCatalog {
  const keys = {
    anthropic: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
    qwen: Boolean(process.env.DASHSCOPE_API_KEY?.trim()),
  };
  const config = loadModelsConfig();
  const rawProviders = [...staticProviders(keys), ollamaProvider(ollama)];
  const providers = rawProviders.map((provider) => {
    const customModels = config.providers?.[provider.id];
    return {
      ...provider,
      customModel: PROVIDERS[provider.id].customModel,
      models: mergeProviderModels(provider.models, customModels),
    };
  });
  return {
    current: { provider: currentProvider, model: currentModel, effort: currentEffort },
    providers,
    efforts: EFFORTS,
  };
}
