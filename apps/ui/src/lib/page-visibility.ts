/** True while the tab is in the background: background tabs must not poll the backend. */
export function isPageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** Calls `onVisible` each time the tab comes back to the foreground. Returns the unsubscribe function. */
export function onPageVisible(onVisible: () => void): () => void {
  if (typeof document === "undefined") return () => undefined;
  const handler = () => { if (!isPageHidden()) onVisible(); };
  document.addEventListener("visibilitychange", handler);
  return () => document.removeEventListener("visibilitychange", handler);
}

/**
 * Self-scheduling poll for components: one request in flight at a time, no timers while the tab is hidden,
 * one immediate refresh when it returns, and backoff (up to `maxMs`) while `poll` reports no change (`false`).
 * `poll` returning true/void keeps the base interval. Returns the stop function.
 */
export function startVisiblePoll(poll: () => Promise<boolean | void>, baseMs: number, maxMs: number = baseMs * 4): () => void {
  let stopped = false;
  let delay = baseMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  const schedule = () => {
    if (stopped) return;
    clearTimeout(timer);
    if (isPageHidden()) return; // resumed by the visibility listener
    timer = setTimeout(run, delay);
  };
  const run = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const changed = await poll().catch(() => false);
      delay = changed === false ? Math.min(maxMs, Math.ceil(delay * 1.5)) : baseMs;
    } finally {
      running = false;
    }
    schedule();
  };
  const offVisible = onPageVisible(() => { delay = baseMs; clearTimeout(timer); void run(); });
  schedule();
  return () => { stopped = true; clearTimeout(timer); offVisible(); };
}
