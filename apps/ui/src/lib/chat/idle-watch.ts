/**
 * Runs `tick` every `intervalMs` until `signal` aborts, skipping ticks while the page is hidden. Used while a conversation is open and
 * idle, to notice runs this browser did not start (scheduled follow-ups, another tab, Telegram). A failing tick is ignored: the next one
 * tries again, and the visible chat is never broken by a background check.
 */
export function watchIdle(signal: AbortSignal, intervalMs: number, tick: () => Promise<void>): void {
  const loop = async () => {
    while (!signal.aborted) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, intervalMs);
        signal.addEventListener("abort", done, { once: true });
      });
      if (signal.aborted) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") continue;
      await tick().catch(() => undefined);
    }
  };
  void loop();
}
