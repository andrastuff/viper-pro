import type { EngineModel, RunEffortLookup } from "viper-engine";
import type { AntigravityClient } from "./client.js";
import type { AntigravitySignatureStore } from "./signatures.js";
import { toAntigravityRequest, type AntigravityEffort } from "./request.js";
import { interpretAntigravityResponse } from "./response.js";
import { sharedRateLimitTracker } from "../rate-limit-tracker.js";

type Gateway = EngineModel["gateway"];
type Request = Parameters<Gateway["generate"]>[0];
type Options = NonNullable<Parameters<Gateway["generate"]>[1]>;
type Result = Awaited<ReturnType<Gateway["generate"]>>;
const unavailable: Result["usage"] = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };

/** Network errors from fetch carry no "Antigravity" text; their name and system code (ECONNRESET, ENOTFOUND) are safe to show. */
function networkReason(error: unknown): string {
  if (!(error instanceof Error)) return "request failed";
  const cause = (error as { cause?: { code?: unknown } }).cause;
  const code = typeof cause?.code === "string" ? cause.code.replace(/[^A-Z0-9_]/g, "").slice(0, 40) : "";
  return [`request failed (${error.name})`, code].filter(Boolean).join(" ");
}

/** A quota that resets in an hour or more ("Resets in 2h50m") will not clear within a retry: report it at once so fallback or the user can act. */
function longQuotaReset(message: string): boolean {
  return /Resets in \d+h/i.test(message);
}

/** Transient failures worth retrying: dropped connection, timeout, short rate limit, a candidate that stopped early (not a safety block). */
function isRetryable(code: string, message: string): boolean {
  if (code === "timeout" || code === "transport") return true;
  if (code === "rate_limited") return !longQuotaReset(message);
  return code === "invalid_response" && /incomplete or blocked \((?!SAFETY|RECITATION|PROHIBITED|BLOCKLIST|SPII)/.test(message);
}

function failure(error: unknown, signal: AbortSignal | undefined, model: string): Result {
  const message = error instanceof Error ? error.message : "";
  const code = signal?.aborted ? "cancelled" : failureCode(error, message);
  const reason = /^Antigravity /.test(message) ? message.slice(0, 340) : networkReason(error);
  if (code === "rate_limited") sharedRateLimitTracker.record({ provider: "antigravity", model, message: reason });
  if (code !== "cancelled") console.log(JSON.stringify({ event: "antigravity_failure", code, reason }));
  return { ok: false, error: { code, message: `Antigravity model request failed: ${reason}`, retryable: isRetryable(code, reason) }, usage: unavailable };
}

const HTTP_CODES: readonly (readonly [RegExp, Extract<Result, { ok: false }>["error"]["code"]])[] = [
  [/HTTP 401|not connected/, "authentication_required"],
  [/HTTP 403/, "permission"],
  [/HTTP 429/, "rate_limited"],
  [/HTTP 5\d\d/, "transport"],
  [/not supported/, "unsupported"],
];

function failureCode(error: unknown, message: string) {
  const known = HTTP_CODES.find(([pattern]) => pattern.test(message));
  if (known) return known[1];
  if (/timed out|timeout/i.test(message) || (error instanceof Error && error.name === "TimeoutError")) return "timeout";
  if (/output limit/.test(message)) return "output_limit";
  if (/signature|metadata|response|candidate|content/i.test(message)) return "invalid_response";
  return "transport";
}

/** Direct model adapter; Viper remains responsible for tool authorization and execution. */
export class AntigravityGateway implements Gateway {
  readonly capabilities: Gateway["capabilities"] = { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ["text", "json", "image", "audio"] };
  constructor(private readonly client: Pick<AntigravityClient, "generate">,
    private readonly signatures: Pick<AntigravitySignatureStore, "load" | "save">,
    private readonly resolveEffort?: RunEffortLookup) {}

  async generate(request: Request, options: Options = {}): Promise<Result> {
    try {
      options.signal?.throwIfAborted();
      if (options.onEvent) throw new Error("Antigravity streaming is not supported");
      const effort: AntigravityEffort | undefined = this.resolveEffort && request.runId
        ? await this.resolveEffort(request.runId).catch(() => undefined)
        : undefined;
      const input = await toAntigravityRequest(request, this.signatures, effort);
      const result = await this.client.generate(request.scope, request.model, input, request.modelCallId, options.signal);
      options.signal?.throwIfAborted();
      const interpreted = await interpretAntigravityResponse(result, request.scope, request.conversationId, this.signatures);
      options.signal?.throwIfAborted();
      if (interpreted.ok) sharedRateLimitTracker.clear("antigravity", request.model);
      return interpreted;
    } catch (error) { return failure(error, options.signal, request.model); }
  }
}
