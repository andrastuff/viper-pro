import type { EngineModel } from "viper-engine";

type Request = Parameters<EngineModel["gateway"]["generate"]>[0];
const MIN_SAMPLE_TOKENS = 32_768;
const MAX_MODELS = 64;
const SAMPLE_COUNT = 5;

/** Match the engine's pre-gateway text heuristic, without counting base64 as text. */
export function approximateRequestTokens(request: Request): number {
  let media = 0;
  const messages = request.messages.map(message => ({
    ...message,
    content: message.content.map(block => {
      if (block.type !== "image" && block.type !== "audio") return block;
      media++;
      return { type: block.type };
    }),
  }));
  const text = JSON.stringify({ messages, tools: request.tools, responseSchema: request.responseSchema });
  const weight = /^[A-Za-z\s\d\p{P}]+$/u.test(text) ? 0.5 : 0.7;
  const words = text.trim().split(/\s+/).length;
  return Math.ceil(Math.ceil(text.length / 3.5) * weight + Math.ceil(words * 1.3) * (1 - weight)) + media * 1600;
}

/** A short rolling median avoids tightening the target after a single unusually dense response. */
export class ContextCalibration {
  private readonly samples = new Map<string, number[]>();

  /** Returns the estimate it computed (for logging) so callers need not serialize the request a second time. */
  observeRequest(provider: string, request: Request, actual: number | null): number | undefined {
    if (actual === null || actual < MIN_SAMPLE_TOKENS) return undefined;
    const estimated = approximateRequestTokens(request);
    this.observe(provider, request.model, estimated, actual);
    return estimated;
  }

  observe(provider: string, model: string, estimated: number, actual: number | null): void {
    if (estimated < MIN_SAMPLE_TOKENS || actual === null || !Number.isSafeInteger(actual) || actual <= 0) return;
    const key = this.key(provider, model);
    const ratios = this.samples.get(key) ?? [];
    this.samples.delete(key);
    this.samples.set(key, [...ratios, actual / estimated].slice(-SAMPLE_COUNT));
    if (this.samples.size > MAX_MODELS) this.samples.delete(this.samples.keys().next().value!);
  }

  margin(provider: string, model: string, fallback: number): number {
    const ratios = this.samples.get(this.key(provider, model));
    if (!ratios || ratios.length < 3) return fallback;
    const median = [...ratios].sort((a, b) => a - b)[Math.floor(ratios.length / 2)]!;
    return Math.max(0.35, Math.min(fallback, 0.95 / median));
  }

  private key(provider: string, model: string): string {
    return JSON.stringify([provider.toLowerCase(), model]);
  }
}

export const contextCalibration = new ContextCalibration();
