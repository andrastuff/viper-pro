import { createConfiguredModelBinding } from "viper-engine";
import type { Clock, CompactToolsOptions, EngineModel } from "viper-engine";
import type { GeminiModelConfig } from "./types.js";
type Gateway = EngineModel["gateway"];
/** Reuse the engine's validated compatible-endpoint adapter: no permissive JSON fallback. */
export class GeminiModelGateway implements Gateway {
  readonly capabilities: Gateway["capabilities"];
  private readonly delegate: Gateway;
  constructor(config: GeminiModelConfig, clock: Clock = { now: () => Date.now() }, compactTools?: CompactToolsOptions) {
    this.delegate = createConfiguredModelBinding({ provider: "openai", apiKey: config.apiKey,
      model: config.model, baseUrl: config.baseUrl, maxRetries: config.maxRetries }, clock, undefined, undefined, compactTools).gateway;
    this.capabilities = this.delegate.capabilities;
  }
  generate(...args: Parameters<Gateway["generate"]>): ReturnType<Gateway["generate"]> {
    return this.delegate.generate(...args);
  }
}
