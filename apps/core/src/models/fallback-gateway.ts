import type { EngineModel } from "viper-engine";
import { sharedRateLimitTracker } from "./rate-limit-tracker.js";

type Gateway = EngineModel["gateway"];
type Generate = Gateway["generate"];
type Request = Parameters<Generate>[0];
type Options = NonNullable<Parameters<Generate>[1]>;
type Result = Awaited<ReturnType<Generate>>;

export interface FallbackTarget {
  readonly provider: string;
  readonly model: string;
  readonly gateway: Gateway;
}

/**
 * Parses comma-separated fallback model IDs from VIPER_MODEL_FALLBACKS (or defaults for known rate-limited models).
 * Format: "modelA,modelB" or "provider:modelA,provider:modelB".
 */
export function parseFallbackSpecs(
  defaultProvider: string,
  primaryModel: string,
  rawEnv?: string,
): readonly { readonly provider: string; readonly model: string }[] {
  const specs = (rawEnv ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const idx = entry.indexOf(":");
      if (idx > 0) return { provider: entry.slice(0, idx).trim(), model: entry.slice(idx + 1).trim() };
      return { provider: defaultProvider, model: entry };
    })
    .filter((item) => item.model && !(item.provider === defaultProvider && item.model === primaryModel));

  if (specs.length > 0) return specs;

  // Built-in safe fallback for Antigravity High -> Medium when quota is exhausted.
  if (defaultProvider === "antigravity" && primaryModel === "gemini-4-hydrogen-sonar") {
    return [{ provider: "antigravity", model: "gemini-3.8-flash-tiered" }];
  }
  return [];
}

/**
 * Wraps a primary gateway with ordered fallback targets. If the primary returns `rate_limited` (HTTP 429)
 * before any output is streamed, each fallback target is tried in order without surfacing the transient 429.
 */
export class FallbackModelGateway implements Gateway {
  readonly capabilities: Gateway["capabilities"];

  constructor(
    private readonly primaryProvider: string,
    private readonly primary: Gateway,
    private readonly fallbacks: readonly FallbackTarget[],
  ) {
    this.capabilities = primary.capabilities;
  }

  async generate(request: Request, options: Options = {}): Promise<Result> {
    let streamed = false;
    const trackedOptions: Options = options.onEvent
      ? {
          ...options,
          onEvent: async (event) => {
            if (event.type !== "usage") streamed = true;
            await options.onEvent!(event);
          },
        }
      : options;

    const first = await this.primary.generate(request, trackedOptions);
    if (first.ok || streamed || first.error.code !== "rate_limited" || this.fallbacks.length === 0) {
      return first;
    }

    sharedRateLimitTracker.record({
      provider: this.primaryProvider,
      model: request.model,
      message: first.error.message,
    });

    for (const target of this.fallbacks) {
      if (options.signal?.aborted) break;
      const limit = sharedRateLimitTracker.getModelLimit(target.provider, target.model);
      if (limit?.limited) continue;

      const nextReq = { ...request, model: target.model } as Request;
      const attempt = await target.gateway.generate(nextReq, trackedOptions);
      if (attempt.ok) {
        sharedRateLimitTracker.clear(target.provider, target.model);
        if (attempt.decision.kind === "final") {
          const marker = `<!--viper:fallback:${target.provider}:${target.model}-->\n`;
          let injected = false;
          const content = attempt.decision.content.map((block) => {
            if (!injected && block.type === "text" && block.text && !block.text.startsWith("<!--viper:fallback:")) {
              injected = true;
              return { ...block, text: `${marker}${block.text}` };
            }
            return block;
          });
          if (injected) return { ...attempt, decision: { ...attempt.decision, content } };
        }
        return attempt;
      }
      if (attempt.error.code === "rate_limited") {
        sharedRateLimitTracker.record({
          provider: target.provider,
          model: target.model,
          message: attempt.error.message,
        });
      }
    }

    return first;
  }
}
