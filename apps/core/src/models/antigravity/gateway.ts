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

function failure(error: unknown, signal: AbortSignal | undefined, model: string): Result {
  const message = error instanceof Error ? error.message : "";
  const code = signal?.aborted ? "cancelled" : failureCode(error, message);
  const reason = /^Antigravity /.test(message) ? message.slice(0, 340) : "request failed";
  if (code === "rate_limited") sharedRateLimitTracker.record({ provider: "antigravity", model, message: reason });
  if (code !== "cancelled") console.log(JSON.stringify({ event: "antigravity_failure", code, reason }));
  return { ok: false, error: { code, message: `Antigravity model request failed: ${reason}`, retryable: code === "rate_limited" || code === "timeout" || code === "transport" }, usage: unavailable };
}

function failureCode(error: unknown, message: string) {
  if (/HTTP 401|not connected/.test(message)) return "authentication_required";
  if (/HTTP 403/.test(message)) return "permission";
  if (/HTTP 429/.test(message)) return "rate_limited";
  if (/not supported/.test(message)) return "unsupported";
  if (/timed out|timeout/i.test(message) || (error instanceof Error && error.name === "TimeoutError")) return "timeout";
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
