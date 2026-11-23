import type { GeminiModelConfig } from "./types.js";
import { parseConfiguredModelConfig } from "viper-engine";

type Environment = Readonly<Record<string, string | undefined>>;

export function parseGeminiModelConfig(env: Environment): GeminiModelConfig {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is required for the gemini provider");
  const model = env.VIPER_GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  const baseUrl = env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/openai/";
  const validated = parseConfiguredModelConfig({ VIPER_MODEL_PROVIDER: "openai", OPENAI_API_KEY: apiKey,
    VIPER_OPENAI_MODEL: model, OPENAI_BASE_URL: baseUrl, VIPER_MODEL_MAX_RETRIES: env.VIPER_MODEL_MAX_RETRIES });
  return Object.freeze({
    provider: "gemini",
    apiKey,
    model,
    baseUrl,
    maxRetries: validated.maxRetries,
  });
}
