import { isViperApiError, type EventStreamItem, type ViperClient } from "@/lib/viper/client";
import { chatError } from "./http-mapping";
import type { ChatError } from "./types";
import { isTransient, RECONNECT_BUDGET_MS } from "./resilience";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface RunWatchHooks {
  readonly events: ViperClient["events"];
  readonly delays: readonly number[];
  /** Resume point for the next connection. */
  readonly cursor: () => string | undefined;
  /** Applies one stream item; returns true when it was a new durable event (progress). */
  readonly onItem: (item: EventStreamItem) => boolean;
  /** The run reached a terminal state (stop reading). */
  readonly isOver: () => boolean;
  /** Snapshot after a gap/expired cursor or early end of stream; true when the run is over. */
  readonly resync: (runId: string, signal: AbortSignal, cursorExpired?: boolean) => Promise<boolean>;
  readonly fail: (error: ChatError) => void;
  /** Connection lost and being re-established (true) or back (false); the run keeps going on the server meanwhile. */
  readonly reconnecting?: (on: boolean) => void;
  readonly syncWaiting?: (runId: string, signal: AbortSignal) => Promise<void>;
}

/**
 * Reads a run's events, reconnects with backoff and re-syncs; stops on a terminal run, abort, 401 or too many failures.
 * Network outages and backend restarts are ridden out for RECONNECT_BUDGET_MS (the durable run keeps working
 * server-side), showing "reconnecting" instead of failing; the replay cursor resumes exactly where it stopped.
 */
export async function watchRun(runId: string, signal: AbortSignal, hooks: RunWatchHooks): Promise<void> {
  const lifetime = new AbortController();
  const poll = waitingPoll(runId, AbortSignal.any([signal, lifetime.signal]), hooks);
  const timer = hooks.syncWaiting && setInterval(() => { void poll(); }, 1_500);
  try { await watchEvents(runId, signal, hooks, poll); }
  finally { clearInterval(timer); lifetime.abort(); }
}

function waitingPoll(runId: string, signal: AbortSignal, hooks: RunWatchHooks) {
  let active: Promise<void> | undefined;
  return () => {
    if (signal.aborted || !hooks.syncWaiting) return;
    active ??= hooks.syncWaiting(runId, signal).catch(() => undefined).finally(() => { active = undefined; });
    return active;
  };
}

async function watchEvents(runId: string, signal: AbortSignal, hooks: RunWatchHooks, poll: () => Promise<void> | undefined): Promise<void> {
  const outage = { since: undefined as number | undefined };
  const connected = () => { if (outage.since !== undefined) { outage.since = undefined; hooks.reconnecting?.(false); } };
  for (let attempt = 0; !signal.aborted; attempt += 1) {
    try {
      const progressed = await readStream(runId, signal, hooks, connected, poll);
      connected();
      if (hooks.isOver() || (await hooks.resync(runId, signal))) return;
      if (progressed) attempt = 0;
    } catch (error) {
      if (signal.aborted) return;
      outage.since ??= Date.now();
      if (await recover(error, runId, attempt, hooks, outage.since, signal)) return;
    }
    await wait(hooks.delays[Math.min(attempt, hooks.delays.length - 1)] ?? 1000);
  }
}

/**
 * One SSE connection; returns whether any new event arrived. Stops early at a terminal event. The connection counts as
 * restored when the stream opens, not at the first event: a run waiting for approval or input sends only heartbeats.
 */
async function readStream(runId: string, signal: AbortSignal, hooks: RunWatchHooks, connected: () => void,
  poll: () => Promise<void> | undefined): Promise<boolean> {
  let progressed = false;
  for await (const item of hooks.events(runId, hooks.cursor(), signal)) {
    connected();
    const type = item.event?.type;
    if (type === "step.started" || (type && /^run\.(completed|partial|failed|cancelled)$/.test(type))) await giveProbeHeadStart(poll());
    if (signal.aborted) break;
    progressed = hooks.onItem(item) || progressed;
    if (hooks.isOver()) break;
  }
  return progressed;
}

/** A quick snapshot can put the remote answer in order. A slow one must never hold the SSE reader. */
async function giveProbeHeadStart(probe?: Promise<void>): Promise<void> {
  if (!probe) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cutoff = new Promise<void>(resolve => { timer = setTimeout(resolve, 200); });
  try { await Promise.race([probe, cutoff]); }
  finally { clearTimeout(timer); }
}

/** Returns true when watching must stop (auth lost, run over, or retries exhausted). */
async function recover(error: unknown, runId: string, attempt: number, hooks: RunWatchHooks, outageSince: number,
  signal: AbortSignal): Promise<boolean> {
  const recovery = await resyncExpiredCursor(error, runId, hooks, signal);
  if (signal.aborted || recovery === null) return true;
  error = recovery.error;
  if (isViperApiError(error) && error.status === 401) {
    hooks.fail(chatError(error));
    return true;
  }
  if (ridingOut(error, outageSince)) { hooks.reconnecting?.(true); return false; }
  if (attempt < hooks.delays.length) return false;
  hooks.reconnecting?.(false);
  hooks.fail({ kind: "network", retryable: false,
    message: "Koneksi ke Viper terputus terlalu lama. Pekerjaan tetap tersimpan di server; muat ulang halaman untuk melihat hasil terbaru." });
  return true;
}

async function resyncExpiredCursor(error: unknown, runId: string, hooks: RunWatchHooks, signal: AbortSignal): Promise<{ error: unknown } | null> {
  if (!isViperApiError(error) || error.status !== 410) return { error };
  try { return await hooks.resync(runId, signal, true) ? null : { error }; }
  catch (resyncError) { return { error: resyncError }; }
}

/** A backend outage (network, restart) within the reconnect budget is waited out, not reported as a failure. */
function ridingOut(error: unknown, outageSince: number): boolean {
  return (isTransient(error) || (error instanceof Error && error.name === "TimeoutError"))
    && Date.now() - outageSince < RECONNECT_BUDGET_MS;
}
