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

function staticProviders(keys: { readonly anthropic: boolean; readonly gemini: boolean; readonly openai: boolean; readonly qwen: boolean }): ProviderInfo[] {
  return [
    {
      id: "anthropic", name: "Anthropic Claude", enabled: keys.anthropic,
      ...(!keys.anthropic ? { disabledReason: "ANTHROPIC_API_KEY belum dikonfigurasi di .env" } : {}),
      models: [
        { id: "claude-opus-5-5", name: "Claude Opus 5.5", badge: "Recommended", description: "Penalaran mendalam untuk masalah kompleks & arsitektur" },
        { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", badge: "Fast", description: "Kecepatan tinggi, hemat token, dan efisien untuk tugas terarah" },
      ],
    },
    {
      id: "gemini", name: "Google Gemini", enabled: keys.gemini,
      ...(!keys.gemini ? { disabledReason: "GEMINI_API_KEY belum dikonfigurasi di .env" } : {}),
      models: [
        { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash", badge: "Next-Gen", description: "Performa tinggi, sangat responsif, dan multimodal mutakhir" },
        { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", badge: "Recommended", description: "Sangat stabil, cepat, dan hemat kuota" },
        { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite", badge: "Fast", description: "Latensi rendah dan keandalan tinggi" },
      ],
    },
    {
      id: "openai", name: "OpenAI", customModel: PROVIDERS.openai.customModel, enabled: keys.openai,
      ...(!keys.openai ? { disabledReason: "OPENAI_API_KEY belum dikonfigurasi di .env" } : {}),
      models: [
        { id: "gpt-4o", name: "GPT-4o", badge: "Flagship", description: "Model serbaguna untuk teks dan penalaran" },
        { id: "gpt-4o-mini", name: "GPT-4o Mini", badge: "Lightweight", description: "Cepat dan hemat biaya untuk tugas standar" },
        { id: "o1", name: "o1", badge: "Reasoning", description: "Penalaran matematika dan logika mendalam" },
      ],
    },
    {
      id: "qwen", name: "Qwen · DashScope", enabled: keys.qwen, customModel: true,
      ...(!keys.qwen ? { disabledReason: "DASHSCOPE_API_KEY belum dikonfigurasi" } : {}),
      models: [
        { id: "qwen-plus", name: "Qwen Plus", description: "Model Qwen serbaguna dengan tool calling" },
        { id: "qwen-flash", name: "Qwen Flash", description: "Model Qwen untuk respons cepat" },
        { id: "qwen-max", name: "Qwen Max", description: "Model Qwen untuk tugas yang lebih kompleks" },
      ],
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
  return {
    current: { provider: currentProvider, model: currentModel, effort: currentEffort },
    providers: [...staticProviders(keys), ollamaProvider(ollama)],
    efforts: EFFORTS,
  };
}
import { PROVIDERS, type Provider } from "./providers.js";

