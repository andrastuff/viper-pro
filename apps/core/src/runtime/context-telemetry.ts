import { performance } from "node:perf_hooks";

/** Timing facts only (no content), so production logs can show where context preparation spends CPU. */
export interface ProjectionStats { readonly calls: number; readonly totalMs: number; readonly maxMs: number }

const MAX_PENDING = 256;
const round = (value: number) => Math.round(value * 100) / 100;

/** Accumulates how often, and for how long, the projection hook ran for one model call (it can run for several candidates per step). */
export class ProjectionTimer {
  private readonly pending = new Map<string, { calls: number; totalMs: number; maxMs: number }>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  time<T>(key: string, work: () => T): T {
    const started = this.now();
    try { return work(); } finally {
      const elapsed = Math.max(0, this.now() - started);
      const entry = this.pending.get(key) ?? { calls: 0, totalMs: 0, maxMs: 0 };
      this.pending.delete(key);
      this.pending.set(key, { calls: entry.calls + 1, totalMs: entry.totalMs + elapsed, maxMs: Math.max(entry.maxMs, elapsed) });
      while (this.pending.size > MAX_PENDING) this.pending.delete(this.pending.keys().next().value as string);
    }
  }

  /** Returns and clears the stats of one model call; undefined when the hook never ran for it. */
  take(key: string): ProjectionStats | undefined {
    const entry = this.pending.get(key);
    if (entry === undefined) return undefined;
    this.pending.delete(key);
    return { calls: entry.calls, totalMs: round(entry.totalMs), maxMs: round(entry.maxMs) };
  }
}

export interface EventLoopStats { readonly p50Ms: number; readonly p99Ms: number; readonly maxMs: number }

const SAMPLE_INTERVAL_MS = 20;
const MAX_SAMPLES = 4096;

/**
 * Event-loop lag since the previous snapshot: the direct cost of synchronous work (e.g. context preparation) to every other
 * run and stream. Self-timed (an unref'd interval and its drift) because perf_hooks.monitorEventLoopDelay was observed not
 * to register a 200 ms block on this runtime (Node 22, Windows).
 */
export class EventLoopMeter {
  private timer: NodeJS.Timeout | undefined;
  private samples: number[] = [];

  constructor(private readonly now: () => number = () => performance.now()) {}

  snapshot(): EventLoopStats | undefined {
    try {
      if (this.timer === undefined) {
        let expected = this.now() + SAMPLE_INTERVAL_MS;
        this.timer = setInterval(() => {
          const at = this.now();
          if (this.samples.length < MAX_SAMPLES) this.samples.push(Math.max(0, at - expected));
          expected = at + SAMPLE_INTERVAL_MS;
        }, SAMPLE_INTERVAL_MS);
        this.timer.unref();
        return undefined; // nothing measured yet
      }
      if (this.samples.length === 0) return undefined;
      const sorted = this.samples.sort((a, b) => a - b);
      this.samples = [];
      const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
      return { p50Ms: round(at(0.5)), p99Ms: round(at(0.99)), maxMs: round(sorted[sorted.length - 1]!) };
    } catch { return undefined; /* measurement is optional */ }
  }
}

export const sharedProjectionTimer = new ProjectionTimer();
export const sharedEventLoopMeter = new EventLoopMeter();

/** estimate/actual > 1 means the provider billed more than the engine's text estimate (compaction fires later than intended). */
export function estimateRatio(estimatedTokens: number | undefined, actualTokens: number | null | undefined): number | null {
  if (estimatedTokens === undefined || !Number.isFinite(estimatedTokens) || estimatedTokens <= 0) return null;
  if (actualTokens === null || actualTokens === undefined || !Number.isSafeInteger(actualTokens) || actualTokens <= 0) return null;
  return Math.round((actualTokens / estimatedTokens) * 1000) / 1000;
}
