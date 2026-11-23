export interface ModelInfo {
  readonly id: string;
  readonly name: string;
  readonly badge?: string;
  readonly description: string;
}

export interface ProviderInfo {
  readonly id: "anthropic" | "gemini" | "openai";
  readonly name: string;
  readonly enabled: boolean;
  readonly disabledReason?: string;
  readonly models: readonly ModelInfo[];
}

export interface EffortInfo {
  readonly id: "low" | "medium" | "high";
  readonly name: string;
  readonly description: string;
}

export interface ModelCatalog {
  readonly current: {
    readonly provider: "anthropic" | "gemini" | "openai";
    readonly model: string;
    readonly effort: "low" | "medium" | "high";
  };
  readonly providers: readonly ProviderInfo[];
  readonly efforts: readonly EffortInfo[];
}

export function getProviderCatalog(
  currentProvider: "anthropic" | "gemini" | "openai",
  currentModel: string,
  currentEffort: "low" | "medium" | "high",
): ModelCatalog {
  const hasAnthropic = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY?.trim());

  return {
    current: { provider: currentProvider, model: currentModel, effort: currentEffort },
    providers: [
      {
        id: "anthropic",
        name: "Anthropic Claude",
        enabled: hasAnthropic,
        ...(!hasAnthropic ? { disabledReason: "ANTHROPIC_API_KEY belum dikonfigurasi di .env" } : {}),
        models: [
          { id: "claude-3-5-sonnet", name: "Claude 3.5 Sonnet", badge: "Recommended", description: "Performa terbaik untuk coding, refactoring, dan penalaran" },
          { id: "claude-3-5-haiku", name: "Claude 3.5 Haiku", badge: "Fast", description: "Kecepatan tinggi, hemat token, dan efisien untuk tugas terarah" },
          { id: "claude-opus-5-5", name: "Claude Opus 5.5", badge: "Deep", description: "Penalaran mendalam untuk masalah kompleks & arsitektur" },
        ],
      },
      {
        id: "gemini",
        name: "Google Gemini",
        enabled: hasGemini,
        ...(!hasGemini ? { disabledReason: "GEMINI_API_KEY belum dikonfigurasi di .env" } : {}),
        models: [
          { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", badge: "Recommended", description: "Sangat stabil, cepat, dan hemat kuota" },
          { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite", badge: "Fast", description: "Latensi rendah dan keandalan tinggi" },
          { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", badge: "High Demand", description: "Generasi terkini (rentan 503 saat lonjakan beban)" },
        ],
      },
      {
        id: "openai",
        name: "OpenAI",
        enabled: hasOpenAi,
        ...(!hasOpenAi ? { disabledReason: "OPENAI_API_KEY belum dikonfigurasi di .env" } : {}),
        models: [
          { id: "gpt-4o", name: "GPT-4o", badge: "Flagship", description: "Model serbaguna untuk teks dan penalaran" },
          { id: "gpt-4o-mini", name: "GPT-4o Mini", badge: "Lightweight", description: "Cepat dan hemat biaya untuk tugas standar" },
          { id: "o1", name: "o1", badge: "Reasoning", description: "Penalaran matematika dan logika mendalam" },
        ],
      },
    ],
    efforts: [
      { id: "low", name: "Low", description: "Eksekusi cepat, CoT minimal" },
      { id: "medium", name: "Medium", description: "Keseimbangan kecepatan & perencanaan" },
      { id: "high", name: "High", description: "Eksplorasi mendalam & penalaran komprehensif" },
    ],
  };
}
