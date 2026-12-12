import { setTimeout as delay } from "node:timers/promises";

/** SSE only wakes the snapshot loop. Replayed events at or below the last observed sequence are stale. */
export function createRunWake(signal: AbortSignal) {
  let seen = 0;
  let pending = 0;
  let waiting: AbortController | undefined;

  return {
    observe(sequence: number) { if (Number.isSafeInteger(sequence)) seen = Math.max(seen, sequence); },
    notify(sequence: number) {
      if (sequence <= Math.max(seen, pending)) return;
      pending = sequence;
      waiting?.abort();
    },
    async sleep(ms: number) {
      signal.throwIfAborted();
      if (pending > seen) { seen = pending; return; }
      const wake = new AbortController();
      waiting = wake;
      try { await delay(ms, undefined, { signal: AbortSignal.any([signal, wake.signal]) }); }
      catch (error) {
        signal.throwIfAborted();
        if (!wake.signal.aborted) throw error;
        seen = Math.max(seen, pending);
      } finally { waiting = undefined; }
    },
  };
}
