import type { Clock } from "viper-engine";
import { createConfiguredModelBinding, parseConfiguredModelConfig } from "viper-engine";
import type { ConfiguredModel, RunEffortLookup } from "viper-engine";
import { GeminiModelGateway } from "./gemini/gateway.js";
import { parseGeminiModelConfig } from "./gemini/config.js";
import type { GeminiModelConfig } from "./gemini/types.js";
import { compatibleBaseUrl, providerFrom, providerModel } from "./providers.js";
import { ResilientModelGateway } from "./resilient-gateway.js";

type CompatibleModel = Extract<ConfiguredModel, { provider: "openai" }> & { compatibility: "qwen" | "ollama" };
// DeepSeek: OpenAI-compatible endpoint; label only, engine compatibility type is limited to qwen | ollama.
type DeepSeekModel = Extract<ConfiguredModel, { provider: "openai" }> & { label: "deepseek" };
export type ProModelConfig = ConfiguredModel | GeminiModelConfig | CompatibleModel | DeepSeekModel;

export function parseProModelConfig(env: Readonly<Record<string, string | undefined>>): ProModelConfig {
  const provider = providerFrom(env);
  if (provider === "gemini") {
    return parseGeminiModelConfig(env);
  }
  if (provider === "deepseek") {
    const config = parseConfiguredModelConfig({
      VIPER_MODEL_PROVIDER: "openai", VIPER_OPENAI_MODEL: providerModel(provider, env),
      OPENAI_API_KEY: env.DEEPSEEK_API_KEY,
      OPENAI_BASE_URL: compatibleBaseUrl(provider, env), VIPER_MODEL_MAX_RETRIES: env.VIPER_MODEL_MAX_RETRIES,
    });
    if (config.provider !== "openai") throw new Error("Invalid DeepSeek model configuration");
    const deepseek: DeepSeekModel = { ...config, label: "deepseek" };
    return deepseek;
  }
  if (provider === "qwen" || provider === "ollama") {
    const config = parseConfiguredModelConfig({
      VIPER_MODEL_PROVIDER: "openai", VIPER_OPENAI_MODEL: providerModel(provider, env),
      OPENAI_API_KEY: provider === "ollama" ? "ollama" : env.DASHSCOPE_API_KEY,
      OPENAI_BASE_URL: compatibleBaseUrl(provider, env), VIPER_MODEL_MAX_RETRIES: env.VIPER_MODEL_MAX_RETRIES,
    });
    if (config.provider !== "openai") throw new Error("Invalid compatible model configuration");
    const compatibility: CompatibleModel["compatibility"] = provider;
    const compatible: CompatibleModel = { ...config, compatibility };
    return compatible;
  }
  return parseConfiguredModelConfig({ ...env, VIPER_MODEL_PROVIDER: provider });
}

export function createProModelBinding(config: ProModelConfig, clock: Clock, runEffort?: RunEffortLookup) {
  // OpenAI-compatible endpoints (Gemini, Qwen, Ollama, OpenAI) get an idle timeout and retries (resilient-gateway.ts).
  // Anthropic keeps the engine's own gateway, which already has model fallbacks and retries.
  if (config.provider === "gemini") {
    const gateway = new ResilientModelGateway(new GeminiModelGateway(config, clock), clock);
    return Object.freeze({
      provider: "gemini",
      model: config.model,
      gateway,
    });
  }
  const binding = createConfiguredModelBinding(config, clock, runEffort);
  const guarded = config.provider === "anthropic" ? binding : Object.freeze({ ...binding, gateway: new ResilientModelGateway(binding.gateway, clock) });
  return "compatibility" in config && config.compatibility ? Object.freeze({ ...guarded, provider: config.compatibility }) : guarded;
}
