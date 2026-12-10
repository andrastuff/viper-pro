import { isPageHidden } from "@/lib/page-visibility";

/** Backoff ceiling as a multiple of the base interval (5 s base -> 30 s when nothing changes). */
const MAX_BACKOFF_FACTOR = 6;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** Resolves when the tab is visible again (no timers while hidden) or `signal` aborts. */
function untilVisible(signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (!isPageHidden() || signal.aborted) return resolve();
    const done = () => {
      if (isPageHidden() && !signal.aborted) return;
      document.removeEventListener("visibilitychange", done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    document.addEventListener("visibilitychange", done);
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * Runs `tick` until `signal` aborts, to notice runs this browser did not start (scheduled follow-ups, another tab,
 * Telegram). Load on the backend stays low:
 *  - a hidden tab sets no timers at all and ticks once, immediately, when it becomes visible again;
 *  - a tick that reports `false` (nothing changed) or fails backs off x1.5 up to 6x the base interval; `true`/void
 *    (activity, or a tick that cannot tell) returns to the base interval.
 * A failing tick is ignored: the visible chat is never broken by a background check.
 */
export function watchIdle(signal: AbortSignal, intervalMs: number, tick: () => Promise<void | boolean>): void {
  const maxMs = intervalMs * MAX_BACKOFF_FACTOR;
  const loop = async () => {
    let delay = intervalMs;
    while (!signal.aborted) {
      if (isPageHidden()) {
        await untilVisible(signal);
        delay = intervalMs;
      } else {
        await sleep(delay, signal);
        if (isPageHidden()) continue;
      }
      if (signal.aborted) return;
      const result = await tick().catch(() => false as const);
      delay = result === false ? Math.min(maxMs, Math.ceil(delay * 1.5)) : intervalMs;
    }
  };
  void loop();
}
