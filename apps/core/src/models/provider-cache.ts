import type { ModelInfo } from "./catalog.js";

export interface ScopedProviderModels {
  readonly agy: readonly ModelInfo[];
  readonly chatgpt: readonly ModelInfo[];
}

interface CacheEntry extends ScopedProviderModels {
  readonly expiresAt: number;
}

const COLD_TIMEOUT_MS = 1_800;

function raceColdTimeout<T>(promise: Promise<T>, fallback: T, ms: number): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    timer.unref?.();
    void promise.then((value) => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(fallback); });
  });
}

/** Stale-while-revalidate cache for external provider model lists so page reloads never stall on remote quota APIs. */
export function scopedProviderCache(ttlMs: number) {
  const entries = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<ScopedProviderModels>>();

  const refresh = (scopeKey: string, loader: () => Promise<ScopedProviderModels>): Promise<ScopedProviderModels> => {
    const running = inFlight.get(scopeKey);
    if (running) return running;
    const job = loader()
      .then((res) => { entries.set(scopeKey, { ...res, expiresAt: Date.now() + ttlMs }); return res; })
      .catch(() => entries.get(scopeKey) ?? { agy: [], chatgpt: [] })
      .finally(() => { inFlight.delete(scopeKey); });
    inFlight.set(scopeKey, job);
    return job;
  };

  return {
    async read(scopeKey: string, loader: () => Promise<ScopedProviderModels>, force = false): Promise<ScopedProviderModels> {
      if (ttlMs <= 0) return loader();
      const cached = entries.get(scopeKey);
      if (!force && cached) {
        if (Date.now() >= cached.expiresAt) void refresh(scopeKey, loader);
        return cached;
      }
      const pending = refresh(scopeKey, loader);
      return force ? pending : raceColdTimeout(pending, { agy: [], chatgpt: [] }, COLD_TIMEOUT_MS);
    },
    invalidate(scopeKey: string): void { entries.delete(scopeKey); },
  };
}
