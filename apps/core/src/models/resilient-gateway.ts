import type { Clock, EngineModel } from "viper-engine";

type Gateway = EngineModel["gateway"];
type Generate = Gateway["generate"];
type Request = Parameters<Generate>[0];
type Options = NonNullable<Parameters<Generate>[1]>;
type Result = Awaited<ReturnType<Generate>>;
type Event = Parameters<NonNullable<Options["onEvent"]>>[0];

export interface ResilienceOptions {
  /** A call that produces no stream event for this long is cut off (it would otherwise wait up to 10 minutes). */
  readonly idleTimeoutMs: number;
  /**
   * Silence allowed before the FIRST event (review 2026-11-30: reasoning models can think quietly for minutes before
   * streaming; the idle timer used to cut them off at 120 s and retry, each retry billed). Defaults to idleTimeoutMs.
   */
  readonly firstEventTimeoutMs?: number;
  /** Extra attempts after a retryable failure, only while nothing was streamed to the user. */
  readonly retries: number;
  readonly backoffMs: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

const MIN_IDLE_MS = 10_000;
const DEFAULT_IDLE_S = 120;
const DEFAULT_FIRST_EVENT_S = 300;
const DEFAULT_RETRIES = 0;
const MAX_RETRIES = 5;

/**
 * VIPER_MODEL_IDLE_TIMEOUT_S (default 120, minimum 10), VIPER_MODEL_FIRST_EVENT_TIMEOUT_S (default 300: silence allowed
 * before the first event) and VIPER_MODEL_RETRIES (default 0, 0-5). Engine-managed runs disable gateway-internal retries
 * (`retries: 0`) so Viper Engine is the single retry owner and accounts every attempt's token usage and call count.
 */
/** Seconds from env as milliseconds (at least MIN_IDLE_MS); the default when unset or invalid. */
function secondsMs(raw: string | undefined, fallbackSeconds: number): number {
  const seconds = Number(raw?.trim() || fallbackSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? Math.max(MIN_IDLE_MS, Math.round(seconds * 1000)) : fallbackSeconds * 1000;
}

export function resilienceFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): ResilienceOptions {
  const retries = Number(env.VIPER_MODEL_RETRIES?.trim() ?? DEFAULT_RETRIES);
  return {
    idleTimeoutMs: secondsMs(env.VIPER_MODEL_IDLE_TIMEOUT_S, DEFAULT_IDLE_S),
    firstEventTimeoutMs: secondsMs(env.VIPER_MODEL_FIRST_EVENT_TIMEOUT_S, DEFAULT_FIRST_EVENT_S),
    retries: Number.isInteger(retries) && retries >= 0 ? Math.min(MAX_RETRIES, retries) : DEFAULT_RETRIES,
    backoffMs: 1000,
  };
}

const UNAVAILABLE = Object.freeze({ source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null });
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function monitorIdle(controller: AbortController, options: Options, timeoutMs: number, firstEventMs = timeoutMs) {
  let idle = false;
  let streamed = false;
  let seen = false;
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { idle = true; controller.abort(new Error("model call idle")); }, seen ? timeoutMs : firstEventMs);
  };
  return {
    arm,
    stop: () => clearTimeout(timer),
    isIdle: () => idle,
    isStreamed: () => streamed,
    /** The limit that was running when the call was cut off: before the first event it is the first-event budget. */
    limitMs: () => (seen ? timeoutMs : firstEventMs),
    onEvent: async (event: Event) => {
      if (controller.signal.aborted) return;
      const emptyText = event.type === "text_delta" && event.text === "";
      const emptyTool = event.type === "tool_call_delta" && event.argumentsDelta === "";
      if (emptyText || emptyTool) return;
      seen = true;
      arm();
      if (event.type !== "usage" && event.type !== "reasoning_delta") streamed = true;
      await options.onEvent?.(event);
    },
  };
}

function timedOut(monitor: ReturnType<typeof monitorIdle>, outer: AbortSignal | undefined) {
  return monitor.isIdle() && !outer?.aborted;
}

async function abortable<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  let abort: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason ?? new Error("Model call cancelled"));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try { return await Promise.race([Promise.resolve().then(() => { signal.throwIfAborted(); return work(); }), cancelled]); }
  finally { if (abort) signal.removeEventListener("abort", abort); }
}

/**
 * Guards a model gateway against calls that hang and against transient provider errors (Gemini 3.8 Flash stayed
 * silent for 150 s with no HTTP status; Hydrogen answered 503 "high demand"):
 * - an idle timer, reset by every stream event, aborts a call that went silent and reports a retryable timeout;
 * - retryable failures (timeout, transport, rate limit, 5xx) are retried with exponential backoff and jitter, but only
 *   while no event reached the caller (a retry after streamed text would show the answer twice), never after the
 *   caller cancelled, and never past the run's deadline.
 * Usage of failed attempts stays in the engine's ledger only through the final result, as before.
 */
export class ResilientModelGateway implements Gateway {
  readonly capabilities: Gateway["capabilities"];
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly delegate: Gateway, private readonly clock: Clock, private readonly options: ResilienceOptions = resilienceFromEnv()) {
    this.capabilities = delegate.capabilities;
    this.sleep = options.sleep ?? realSleep;
  }

  async generate(request: Request, options: Options = {}): Promise<Result> {
    for (let attempt = 0; ; attempt += 1) {
      const { result, streamed } = await this.attempt(request, options);
      if (!result.ok && streamed) {
        // Partial output already reached the caller: mark non-retryable so neither Core nor Engine repeats it.
        return { ...result, error: { ...result.error, retryable: false } } as Result;
      }
      if (!this.canRetry(result, streamed, attempt, options)) return result;
      const wait = this.options.backoffMs * 2 ** attempt * (1 + Math.random() * 0.25);
      if (request.deadlineAt !== undefined && this.clock.now() + wait >= request.deadlineAt) return result;
      await this.sleep(wait);
      if (options.signal?.aborted) return result;
    }
  }

  private canRetry(result: Result, streamed: boolean, attempt: number, options: Options): boolean {
    return !result.ok && result.error.retryable && !streamed && !options.signal?.aborted && attempt < this.options.retries;
  }

  private async attempt(request: Request, options: Options): Promise<{ result: Result; streamed: boolean }> {
    const controller = new AbortController();
    const outer = options.signal;
    const unbind = bindAbortSignal(controller, outer);
    const monitor = monitorIdle(controller, options, this.options.idleTimeoutMs, this.options.firstEventTimeoutMs);
    monitor.arm();
    const callOptions: Options = this.delegate.capabilities?.streaming
      ? { signal: controller.signal, onEvent: monitor.onEvent }
      : { signal: controller.signal };
    try {
      const result = await abortable(controller.signal, () => this.delegate.generate(request, callOptions));
      const finalResult = timedOut(monitor, outer) ? timeoutResult(monitor.limitMs()) : result;
      return { result: finalResult, streamed: monitor.isStreamed() };
    } catch (error) {
      if (timedOut(monitor, outer)) return { result: timeoutResult(monitor.limitMs()), streamed: monitor.isStreamed() };
      if (outer?.aborted) return { result: cancelledResult(), streamed: monitor.isStreamed() };
      throw error;
    } finally {
      monitor.stop();
      unbind();
    }
  }
}

function cancelledResult(): Result {
  return { ok: false, usage: UNAVAILABLE, error: { code: "cancelled", retryable: false, message: "Model call cancelled" } } as Result;
}

function bindAbortSignal(controller: AbortController, outer?: AbortSignal): () => void {
  if (!outer) return () => {};
  const forward = () => controller.abort(outer.reason);
  if (outer.aborted) {
    forward();
    return () => {};
  }
  outer.addEventListener("abort", forward, { once: true });
  return () => outer.removeEventListener("abort", forward);
}

function timeoutResult(limitMs: number): Result {
  const limit = limitMs >= 1000 ? `${Math.round(limitMs / 1000)} s` : `${limitMs} ms`;
  return { ok: false, usage: UNAVAILABLE, error: { code: "timeout", retryable: true,
    message: `Model call produced no output for ${limit}` } } as Result;
}
