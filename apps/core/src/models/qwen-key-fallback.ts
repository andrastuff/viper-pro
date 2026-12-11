import type { EngineModel } from "viper-engine";

type Gateway = EngineModel["gateway"];
type Generate = Gateway["generate"];
type Request = Parameters<Generate>[0];
type Options = NonNullable<Parameters<Generate>[1]>;
type Result = Awaited<ReturnType<Generate>>;

/**
 * Only a rejected-credential failure (HTTP 401 → `authentication_required`) triggers the env-key fallback: an invalid or
 * exhausted saved key. `permission` also covers content-filter/refusal (not a key problem) and `rate_limited` is a quota
 * cooldown the engine already handles, so neither falls back.
 */
export function isQwenAuthFailure(result: Result): boolean {
  return !result.ok && result.error.code === "authentication_required";
}

/**
 * Qwen key resilience: the active key may be a saved per-account key (encrypted DB) that runs out or is revoked. When the
 * provider rejects it, retry once with the server .env key (kept available as an automatic backup). The fallback gateway is
 * built lazily on the first rejection and reused; if it also fails, its result is returned (no retry loop). Canonical history
 * and the engine ledger are untouched — this only swaps the credential for the projected call.
 */
export function withQwenEnvKeyFallback(primary: Gateway, fallbackFactory: () => Gateway | undefined): Gateway {
  let fallback: Gateway | undefined;
  let resolved = false;
  return {
    capabilities: primary.capabilities,
    async generate(request: Request, options: Options = {}): Promise<Result> {
      const result = await primary.generate(request, options);
      if (!isQwenAuthFailure(result)) return result;
      if (!resolved) {
        fallback = fallbackFactory();
        resolved = true;
      }
      if (!fallback) return result;
      return fallback.generate(request, options);
    },
  };
}
