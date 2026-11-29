import type { Message } from "viper-engine";

/**
 * Anthropic caches only at the breakpoints the engine sets: last tool, first system block, and the automatic tail. Changing any
 * earlier history message therefore falls back to the system breakpoint and rewrites the WHOLE history at 1.25x (measured: a 43k run
 * rewrote ~30k tokens every 3 calls to save ~3k per call). Pruning only pays once the context is genuinely near its limit, so below
 * PRUNE_PRESSURE of the window nothing is pruned, and above it pruning moves in large batches so a rewrite happens rarely.
 */
export const PRUNE_PRESSURE = 0.5;
export const PRESSURE_PRUNE_BATCH = 16;
/** A provider bills an image by its pixels, not its base64 length (~1.6k tokens for a typical screenshot). */
const MEDIA_TOKENS = 1600;

/** Rough prompt size that ignores base64 media data: a single screenshot would otherwise count as ~250k "tokens". */
export function estimateTokens(messages: readonly Message[]): number {
  let chars = 0;
  let media = 0;
  for (const message of messages) {
    const content = (message as { content?: readonly unknown[] }).content ?? [];
    const textOnly = content.filter((block) => {
      const type = (block as { type?: string }).type;
      if (type === "image" || type === "audio" || type === "file" || type === "document") { media++; return false; }
      return true;
    });
    chars += JSON.stringify({ ...message, content: textOnly }).length;
  }
  return Math.ceil(chars / 4) + media * MEDIA_TOKENS;
}

/** True when the UNPRUNED history is large enough that pruning is worth the cache rewrite. It only grows within a run, so it never flip-flops. */
export function underPrunePressure(estimatedTokens: number, contextWindow: number): boolean {
  return contextWindow > 0 && estimatedTokens / contextWindow >= PRUNE_PRESSURE;
}
