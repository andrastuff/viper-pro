import { isViperApiError } from "@/lib/viper/client";

/** How long a running task is followed through an outage before the UI gives up and offers a manual retry. */
export const RECONNECT_BUDGET_MS = 10 * 60_000;
/** Send retries while the backend is unreachable (about 30 s in total). */
export const SEND_RETRY_DELAYS_MS: readonly number[] = Object.freeze([1_000, 2_000, 4_000, 8_000, 15_000]);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const abortableWait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) { resolve(); return; }
  const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); resolve(); };
  signal.addEventListener("abort", onAbort, { once: true });
});

/** Polls backend readiness until Core reports ready, `signal` aborts, or `budgetMs` elapses. */
export async function waitForBackendReady(
  checkReady: (signal: AbortSignal) => Promise<boolean>,
  signal: AbortSignal,
  pollMs = 2_000,
  budgetMs = 180_000,
): Promise<boolean> {
  const started = Date.now();
  while (!signal.aborted && Date.now() - started < budgetMs) {
    await abortableWait(pollMs, signal);
    if (signal.aborted) return false;
    try {
      if (await checkReady(signal)) return true;
    } catch { /* wait next poll */ }
  }
  return false;
}

/**
 * The backend could not be reached or is restarting: no response (network), a proxy 5xx without the server's error
 * body, or an explicit "unavailable / rate limited". Safe to retry; everything else is a real answer from the server.
 */
export function isTransient(error: unknown): boolean {
  if (!isViperApiError(error)) return false;
  if (error.status === 0) return true;
  if (error.code === "CONNECTION_UNAVAILABLE" || error.code === "RATE_LIMITED") return true;
  return error.status >= 500 && error.code.startsWith("HTTP_");
}

export class ReconnectAbortedError extends Error {
  constructor() { super("Reconnect aborted"); this.name = "ReconnectAbortedError"; }
}

function clearReconnecting(attempt: number, reconnecting: (on: boolean) => void): void {
  if (attempt > 0) reconnecting(false);
}

async function waitBeforeRetry(
  attempt: number,
  error: unknown,
  delays: readonly number[],
  reconnecting: (on: boolean) => void,
  signal?: AbortSignal,
): Promise<void> {
  const delay = delays[attempt];
  if (!isTransient(error) || delay === undefined) {
    clearReconnecting(attempt, reconnecting);
    throw error;
  }
  reconnecting(true);
  await (signal ? abortableWait(delay, signal) : wait(delay));
  if (signal?.aborted) { reconnecting(false); throw new ReconnectAbortedError(); }
}

/**
 * Runs `work`, retrying transient failures with backoff while `reconnecting(true)` is shown. Only for requests that are
 * safe to repeat (idempotency key reused by the caller, or read-only). Rethrows the last error when retries are spent.
 */
export async function withReconnect<T>(work: () => Promise<T>, reconnecting: (on: boolean) => void,
  delays: readonly number[] = SEND_RETRY_DELAYS_MS, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    if (signal?.aborted) throw new ReconnectAbortedError();
    try {
      const result = await work();
      clearReconnecting(attempt, reconnecting);
      return result;
    } catch (error) {
      if (signal?.aborted) { clearReconnecting(attempt, reconnecting); throw new ReconnectAbortedError(); }
      await waitBeforeRetry(attempt, error, delays, reconnecting, signal);
    }
  }
}
