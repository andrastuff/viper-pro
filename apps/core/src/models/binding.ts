import type { Clock } from "viper-engine";
import { createConfiguredModelBinding, parseConfiguredModelConfig } from "viper-engine";
import type { ConfiguredModel, RunEffortLookup } from "viper-engine";
import { GeminiModelGateway } from "./gemini/gateway.js";
import { parseGeminiModelConfig } from "./gemini/config.js";
import type { GeminiModelConfig } from "./gemini/types.js";
import { compatibleBaseUrl, providerFrom, providerModel } from "./providers.js";

type CompatibleModel = Extract<ConfiguredModel, { provider: "openai" }> & { compatibility: "qwen" | "ollama" };
export type ProModelConfig = ConfiguredModel | GeminiModelConfig | CompatibleModel;

export function parseProModelConfig(env: Readonly<Record<string, string | undefined>>): ProModelConfig {
  const provider = providerFrom(env);
  if (provider === "gemini") {
    return parseGeminiModelConfig(env);
  }
  if (provider === "qwen" || provider === "ollama") {
    const config = parseConfiguredModelConfig({
      VIPER_MODEL_PROVIDER: "openai", VIPER_OPENAI_MODEL: providerModel(provider, env),
      OPENAI_API_KEY: provider === "ollama" ? "ollama" : env.DASHSCOPE_API_KEY,
      OPENAI_BASE_URL: compatibleBaseUrl(provider, env), VIPER_MODEL_MAX_RETRIES: env.VIPER_MODEL_MAX_RETRIES,
    });
    if (config.provider !== "openai") throw new Error("Invalid compatible model configuration");
    const compatible: CompatibleModel = { ...config, compatibility: provider };
    return compatible;
  }
  return parseConfiguredModelConfig({ ...env, VIPER_MODEL_PROVIDER: provider });
}

export function createProModelBinding(config: ProModelConfig, clock: Clock, runEffort?: RunEffortLookup) {
  if (config.provider === "gemini") {
    const gateway = new GeminiModelGateway(config, clock);
    return Object.freeze({
      provider: "gemini",
      model: config.model,
      gateway,
    });
  }
  const binding = createConfiguredModelBinding(config, clock, runEffort);
  return "compatibility" in config && config.compatibility ? Object.freeze({ ...binding, provider: config.compatibility }) : binding;
}
