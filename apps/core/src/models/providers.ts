export const PROVIDERS = {
  // Sonnet, not Opus: Opus drains a Claude Pro quota (and API budget) several times faster; Opus stays one click away.
  anthropic: { modelEnv: "VIPER_MODEL", keyEnv: "ANTHROPIC_API_KEY", defaultModel: "claude-sonnet-5-5", customModel: false },
  gemini: { modelEnv: "VIPER_GEMINI_MODEL", keyEnv: "GEMINI_API_KEY", defaultModel: "gemini-3.8-flash", customModel: false },
  antigravity: { modelEnv: "VIPER_ANTIGRAVITY_MODEL", keyEnv: null, defaultModel: "gemini-2.5-flash-thinking", customModel: true },
  chatgpt: { modelEnv: "VIPER_CHATGPT_MODEL", keyEnv: null, defaultModel: "gpt-6.2-sol", customModel: true },
  // OpenAI-compatible endpoints and DashScope serve many model names beyond the curated list: keep them open.
  openai: { modelEnv: "VIPER_OPENAI_MODEL", keyEnv: "OPENAI_API_KEY", defaultModel: "gpt-4o", customModel: true },
  qwen: { modelEnv: "VIPER_QWEN_MODEL", keyEnv: "DASHSCOPE_API_KEY", defaultModel: "qwen3.8-flash", customModel: true },
  deepseek: { modelEnv: "VIPER_DEEPSEEK_MODEL", keyEnv: "DEEPSEEK_API_KEY", defaultModel: "deepseek-chat", customModel: true },
  ollama: { modelEnv: "VIPER_OLLAMA_MODEL", keyEnv: null, defaultModel: "qwen3:8b", customModel: true },
} as const;

export type Provider = keyof typeof PROVIDERS;
export type ModelEnvironment = Readonly<Record<string, string | undefined>>;
export const isProvider = (value: unknown): value is Provider => typeof value === "string" && Object.hasOwn(PROVIDERS, value);
export const validModelId = (model: string) => /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model);

export function providerFrom(env: ModelEnvironment): Provider {
  const value = env.VIPER_MODEL_PROVIDER?.trim().toLowerCase() || "anthropic";
  if (!isProvider(value)) throw new Error("Unsupported VIPER_MODEL_PROVIDER");
  return value;
}

export function providerModel(provider: Provider, env: ModelEnvironment): string {
  const entry = PROVIDERS[provider];
  return env[entry.modelEnv]?.trim() || entry.defaultModel;
}

function isAllowedUrl(url: URL): boolean {
  if (url.username || url.password || url.hash || url.search) return false;
  if (url.protocol === "https:") return true;
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  return url.protocol === "http:" && local;
}

export function compatibleBaseUrl(provider: "qwen" | "ollama" | "deepseek", env: ModelEnvironment): string {
  const configured = provider === "qwen" ? env.DASHSCOPE_BASE_URL : provider === "deepseek" ? env.DEEPSEEK_BASE_URL : env.OLLAMA_BASE_URL;
  const fallback = provider === "qwen" ? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1" : provider === "deepseek" ? "https://api.deepseek.com/v1" : "http://127.0.0.1:11434/v1";
  const url = new URL(configured?.trim() || fallback);
  if (!isAllowedUrl(url)) {
    throw new Error("Model endpoint must be HTTPS or loopback HTTP, without credentials, query or fragment");
  }
  return url.href.replace(/\/$/, "");
}
