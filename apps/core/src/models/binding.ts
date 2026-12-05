import type { Clock, EngineModel } from "viper-engine";
import { createConfiguredModelBinding, parseConfiguredModelConfig } from "viper-engine";
import type { ConfiguredModel, RunEffortLookup } from "viper-engine";
import { GeminiModelGateway } from "./gemini/gateway.js";
import { parseGeminiModelConfig } from "./gemini/config.js";
import type { GeminiModelConfig } from "./gemini/types.js";
import { compatibleBaseUrl, providerFrom, providerModel, validModelId } from "./providers.js";
import { sharedRateLimitTracker } from "./rate-limit-tracker.js";
import { ResilientModelGateway } from "./resilient-gateway.js";
export { FallbackModelGateway, parseFallbackSpecs, type FallbackTarget } from "./fallback-gateway.js";

type Gateway = EngineModel["gateway"];

/** Records HTTP 429 cooldowns per provider/model and clears them on success without changing gateway behavior. */
export function withRateLimitTracking(provider: string, gateway: Gateway): Gateway {
  return {
    capabilities: gateway.capabilities,
    async generate(request, options) {
      const result = await gateway.generate(request, options);
      if (result.ok) {
        sharedRateLimitTracker.clear(provider, request.model);
      } else if (result.error.code === "rate_limited") {
        sharedRateLimitTracker.record({ provider, model: request.model, message: result.error.message });
      }
      return result;
    },
  };
}

type CompatibleModel = Extract<ConfiguredModel, { provider: "openai" }> & { compatibility: "qwen" | "ollama" };
// DeepSeek: OpenAI-compatible endpoint; label only, engine compatibility type is limited to qwen | ollama.
type DeepSeekModel = Extract<ConfiguredModel, { provider: "openai" }> & { label: "deepseek" };
type BridgeModel = { readonly provider: "antigravity"; readonly model: string } | { readonly provider: "chatgpt"; readonly model: string };
export type ProModelConfig = ConfiguredModel | GeminiModelConfig | CompatibleModel | DeepSeekModel | BridgeModel;

function parseDeepSeekModelConfig(env: Readonly<Record<string, string | undefined>>): DeepSeekModel {
  const config = parseConfiguredModelConfig({
    VIPER_MODEL_PROVIDER: "openai", VIPER_OPENAI_MODEL: providerModel("deepseek", env),
    OPENAI_API_KEY: env.DEEPSEEK_API_KEY,
    OPENAI_BASE_URL: compatibleBaseUrl("deepseek", env), VIPER_MODEL_MAX_RETRIES: env.VIPER_MODEL_MAX_RETRIES,
  });
  if (config.provider !== "openai") throw new Error("Invalid DeepSeek model configuration");
  const deepseek: DeepSeekModel = { ...config, label: "deepseek" };
  return deepseek;
}

export function parseProModelConfig(env: Readonly<Record<string, string | undefined>>): ProModelConfig {
  const provider = providerFrom(env);
  if (provider === "antigravity" || provider === "chatgpt") {
    const model = providerModel(provider, env);
    if (!validModelId(model)) throw new Error("Invalid bridge model");
    return { provider, model };
  }
  if (provider === "gemini") {
    return parseGeminiModelConfig(env);
  }
  if (provider === "deepseek") return parseDeepSeekModelConfig(env);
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
  if (config.provider === "antigravity" || config.provider === "chatgpt") throw new Error("Bridge models require their scoped gateway");
  if (config.provider === "gemini") {
    const tracked = withRateLimitTracking("gemini", new GeminiModelGateway(config, clock));
    return Object.freeze({
      provider: "gemini",
      model: config.model,
      gateway: new ResilientModelGateway(tracked, clock),
    });
  }
  const binding = createConfiguredModelBinding(config, clock, runEffort);
  const provider = "compatibility" in config && config.compatibility ? config.compatibility : binding.provider;
  const tracked = withRateLimitTracking(provider, binding.gateway);
  const gateway = config.provider === "anthropic" ? tracked : new ResilientModelGateway(tracked, clock);
  return Object.freeze({ ...binding, provider, gateway });
}
