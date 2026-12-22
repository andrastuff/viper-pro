/** Anthropic keeps a prompt prefix for 5 minutes after its last use; the margin covers queueing and clock skew. */
const ANTHROPIC_WARM_MS = 4.5 * 60_000;

/**
 * Whether a new run should start on the previous run's exact context view. Worth it only while the provider cache is
 * warm and a cached read is much cheaper than a rewrite. Replaying 14 days of runs (2026-12): about 20% less weighted
 * input cost on Anthropic; 0-9% on Qwen/DeepSeek, sometimes a loss, so those keep starting fresh.
 */
export function reuseWarmContext(prior: { readonly provider?: string; readonly endedAt: number }, now: number): boolean {
  return prior.provider === "anthropic" && now - prior.endedAt < ANTHROPIC_WARM_MS;
}
