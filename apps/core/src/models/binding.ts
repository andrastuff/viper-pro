import type { AnthropicToolSearchOptions, Clock, EngineModel } from "viper-engine";
import { createConfiguredModelBinding, parseConfiguredModelConfig } from "viper-engine";
import type { ConfiguredModel, RunEffortLookup } from "viper-engine";
import { GeminiModelGateway } from "./gemini/gateway.js";
import { parseGeminiModelConfig } from "./gemini/config.js";
import type { GeminiModelConfig } from "./gemini/types.js";
import { compatibleBaseUrl, providerEndpoint, providerFrom, providerModel, validModelId } from "./providers.js";
import { sharedRateLimitTracker } from "./rate-limit-tracker.js";
import { resilienceFromEnv, ResilientModelGateway } from "./resilient-gateway.js";
import { activeKeyValueForSource } from "../auth/model-keys.js";
import { withQwenEnvKeyFallback } from "./qwen-key-fallback.js";

const engineGuardOptions = () => ({ ...resilienceFromEnv(), retries: 0 });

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
type BridgeModel = { readonly provider: "antigravity"; readonly model: string } | { readonly provider: "chatgpt"; readonly model: string };
export type ProModelConfig = ConfiguredModel | GeminiModelConfig | CompatibleModel | BridgeModel;

function parseStandardProviderConfig(provider: "anthropic" | "openai", env: Readonly<Record<string, string | undefined>>) {
  const endpointKey = provider === "openai" ? "OPENAI_BASE_URL" : "ANTHROPIC_BASE_URL";
  return parseConfiguredModelConfig({
    ...env,
    VIPER_MODEL_PROVIDER: provider,
    [endpointKey]: providerEndpoint(provider, env),
  });
}

export function parseProModelConfig(env: Readonly<Record<string, string | undefined>>): ProModelConfig {
  const provider = providerFrom(env);
  if (provider === "antigravity" || provider === "chatgpt") {
    const model = providerModel(provider, env);
    if (!validModelId(model)) throw new Error("Invalid bridge model");
    return { provider, model };
  }
  if (provider === "gemini") return parseGeminiModelConfig(env);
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
  return parseStandardProviderConfig(provider, env);
}

/**
 * Anthropic native Tool Search (Sonnet 5.5 only) is OFF by default: the vendored engine replays search blocks only for
 * the last 32 tool-call turns, so in runs past ~32 turns a `tool_search_tool_result` can lose the `server_tool_use` of
 * the previous turn and Anthropic rejects every following request with 400 (reproduced 2026-12-13,
 * .viper/eval/repro-toolsearch-orphan.mjs). Set VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH=1 once the engine is fixed.
 */
export function nativeToolSearchEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true|on|yes)$/i.test(env.VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH?.trim() ?? "");
}

export function createProModelBinding(config: ProModelConfig, clock: Clock, runEffort?: RunEffortLookup,
  toolSearch?: AnthropicToolSearchOptions, enableKeyFallback?: boolean) {
  // All provider gateways (including Anthropic) get idle/first-event timeouts and streamed-output guards via
  // ResilientModelGateway (`retries: 0`: Viper Engine owns retries so every attempt is accounted).
  if (config.provider === "antigravity" || config.provider === "chatgpt") throw new Error("Bridge models require their scoped gateway");
  if (config.provider === "gemini") {
    const tracked = withRateLimitTracking("gemini", new GeminiModelGateway(config, clock));
    return Object.freeze({
      provider: "gemini",
      model: config.model,
      gateway: new ResilientModelGateway(tracked, clock, engineGuardOptions()),
    });
  }
  const base = process.env.ANTHROPIC_BASE_URL?.trim().replace(/\/$/, "");
  const nativeSearch = config.provider === "anthropic" && (!base || base === "https://api.anthropic.com") &&
    nativeToolSearchEnabled() ? toolSearch : undefined;
  const binding = createConfiguredModelBinding(config, clock, runEffort, nativeSearch);
  const provider = "compatibility" in config && config.compatibility ? config.compatibility : binding.provider;
  const tracked = withRateLimitTracking(provider, binding.gateway);
  const gateway = qwenKeyFallbackGateway(new ResilientModelGateway(tracked, clock, engineGuardOptions()),
    provider, config, clock, runEffort, toolSearch, enableKeyFallback);
  return Object.freeze({ ...binding, provider, gateway });
}

/**
 * Qwen: when the active (saved per-account) key is rejected, fall back to the server .env key as an automatic backup. The
 * fallback binding is built without its own fallback (enableKeyFallback=false) so a rejected env key cannot loop.
 */
function qwenKeyFallbackGateway(gateway: Gateway, provider: string, config: ProModelConfig, clock: Clock,
  runEffort?: RunEffortLookup, toolSearch?: AnthropicToolSearchOptions, enableKeyFallback = true): Gateway {
  if (!enableKeyFallback || provider !== "qwen") return gateway;
  const envKey = activeKeyValueForSource("qwen", "environment", process.env);
  const activeKey = process.env.DASHSCOPE_API_KEY?.trim();
  if (!envKey || envKey === activeKey) return gateway;
  const model = config.model;
  const fallbackFactory = () => createProModelBinding(
    parseProModelConfig({ ...process.env, VIPER_MODEL_PROVIDER: "qwen", VIPER_QWEN_MODEL: model, DASHSCOPE_API_KEY: envKey }),
    clock, runEffort, toolSearch, false).gateway;
  return withQwenEnvKeyFallback(gateway, fallbackFactory);
}
