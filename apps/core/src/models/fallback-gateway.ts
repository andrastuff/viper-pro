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
 * Parses comma-separated fallback model IDs from VIPER_MODEL_FALLBACK_TARGETS (VIPER_MODEL_FALLBACKS is the engine's true/false switch) (or defaults for known rate-limited models).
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

const MARKER_PREFIX = "<!--viper:fallback:";

/** Tags the first text block of a final answer so the UI can show which model answered; tool calls and untagged answers pass through. */
function markFallbackAnswer(attempt: Result, target: FallbackTarget): Result {
  if (!attempt.ok || attempt.decision.kind !== "final") return attempt;
  const marker = `${MARKER_PREFIX}${target.provider}:${target.model}-->\n`;
  let injected = false;
  const content = attempt.decision.content.map((block) => {
    if (!injected && block.type === "text" && block.text && !block.text.startsWith(MARKER_PREFIX)) {
      injected = true;
      return { ...block, text: `${marker}${block.text}` };
    }
    return block;
  });
  return injected ? { ...attempt, decision: { ...attempt.decision, content } } : attempt;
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
    const progress = { streamed: false };
    const trackedOptions = trackStreaming(options, progress);
    const first = await this.primary.generate(request, trackedOptions);
    if (first.ok || !isFallbackCase(first, progress, this.fallbacks.length)) return first;

    sharedRateLimitTracker.record({ provider: this.primaryProvider, model: request.model, message: first.error.message });
    for (const target of this.fallbacks) {
      if (options.signal?.aborted) break;
      const answer = await this.attempt(target, request, trackedOptions);
      if (answer) return answer;
    }
    return first;
  }

  /** One fallback target: its answer when it succeeds; undefined when it is cooling down or fails (a 429 starts its cooldown). */
  private async attempt(target: FallbackTarget, request: Request, options: Options): Promise<Result | undefined> {
    if (sharedRateLimitTracker.getModelLimit(target.provider, target.model)?.limited) return undefined;
    const attempt = await target.gateway.generate({ ...request, model: target.model } as Request, options);
    if (attempt.ok) {
      sharedRateLimitTracker.clear(target.provider, target.model);
      return markFallbackAnswer(attempt, target);
    }
    if (attempt.error.code === "rate_limited") sharedRateLimitTracker.record({ provider: target.provider, model: target.model, message: attempt.error.message });
    return undefined;
  }
}

/** Only a 429 that arrived before any output was streamed, with somewhere to fall back to, is worth retrying elsewhere. */
function isFallbackCase(first: Result, progress: { readonly streamed: boolean }, fallbackCount: number): boolean {
  return !first.ok && !progress.streamed && first.error.code === "rate_limited" && fallbackCount > 0;
}

/** Remembers whether any output (anything but usage accounting) reached the caller: after that a fallback would repeat text. */
function trackStreaming(options: Options, progress: { streamed: boolean }): Options {
  if (!options.onEvent) return options;
  return {
    ...options,
    onEvent: async (event) => {
      if (event.type !== "usage") progress.streamed = true;
      await options.onEvent!(event);
    },
  };
}
