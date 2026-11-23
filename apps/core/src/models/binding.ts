import type { Clock } from "viper-engine";
import { createConfiguredModelBinding, parseConfiguredModelConfig } from "viper-engine";
import type { ConfiguredModel, RunEffortLookup } from "viper-engine";
import { GeminiModelGateway } from "./gemini/gateway.js";
import { parseGeminiModelConfig } from "./gemini/config.js";
import type { GeminiModelConfig } from "./gemini/types.js";

export type ProModelConfig = ConfiguredModel | GeminiModelConfig;

export function parseProModelConfig(env: Readonly<Record<string, string | undefined>>): ProModelConfig {
  const provider = env.VIPER_MODEL_PROVIDER?.trim().toLowerCase() || "anthropic";
  if (provider === "gemini") {
    return parseGeminiModelConfig(env);
  }
  return parseConfiguredModelConfig(env);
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
  return createConfiguredModelBinding(config, clock, runEffort);
}
