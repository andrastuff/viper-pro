import type { EngineModel, TrustedScope } from "viper-engine";
import { createReplayPlanRequest } from "./request.js";
import { interpretPlanResponse } from "./response.js";
import { readCompletedResponse } from "./stream.js";
import type { ChatGptReplayStore } from "./replay.js";

type Gateway = EngineModel["gateway"];
type Request = Parameters<Gateway["generate"]>[0];
type Options = NonNullable<Parameters<Gateway["generate"]>[1]>;
type Result = Awaited<ReturnType<Gateway["generate"]>>;
const unavailable: Result["usage"] = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };

function failureReason(error: unknown, message: string): string {
  const http = message.match(/HTTP \d{3}/)?.[0];
  if (http) return http;
  if (/^(?:Responses |Invalid Responses|Response |Empty response|ChatGPT (?:plan|replay) )/.test(message)) {
    return message.slice(0, 120);
  }
  return error instanceof Error && error.name ? error.name : "request failed";
}

function failure(error: unknown, signal?: AbortSignal): Result {
  const message = error instanceof Error ? error.message : "";
  const code = signal?.aborted ? "cancelled" : failureCode(error, message);
  const reason = code === "cancelled" ? "cancelled" : failureReason(error, message);
  if (code !== "cancelled") console.log(JSON.stringify({ event: "chatgpt_failure", code, reason }));
  return { ok: false, error: { code, message: "ChatGPT plan request failed", retryable: ["rate_limited", "timeout", "transport"].includes(code), ...(code === "cancelled" ? {} : { diagnostic: reason }) }, usage: unavailable };
}

function failureCode(error: unknown, message: string) {
  if (/HTTP 401|not connected/.test(message)) return "authentication_required";
  if (/HTTP 403/.test(message)) return "permission";
  if (/HTTP 429|usage limit reached/.test(message)) return "rate_limited";
  if (/timed out|timeout/i.test(message) || (error instanceof Error && error.name === "TimeoutError")) return "timeout";
  if (/not supported/.test(message)) return "unsupported";
  if (/invalid|empty|incomplete|completed|refused|ChatGPT replay/i.test(message)) return "invalid_response";
  return "transport";
}

/** Direct Responses API adapter; the token is resolved for each authenticated Viper user. */
export class ChatGptPlanGateway implements Gateway {
  readonly capabilities: Gateway["capabilities"] = { toolCalling: true, streaming: true, structuredOutput: false, contentTypes: ["text", "json"] };
  constructor(private readonly tokenFor: (scope: TrustedScope) => Promise<string | null>,
    private readonly replay: Pick<ChatGptReplayStore, "load" | "capture">, private readonly fetcher: typeof fetch = fetch) {}

  async generate(request: Request, options: Options = {}): Promise<Result> {
    try {
      options.signal?.throwIfAborted();
      const input = await createReplayPlanRequest(request, this.replay);
      const token = await this.tokenFor(request.scope);
      if (!token) throw new Error("ChatGPT plan not connected");
      const result = await this.fetcher("https://api.openai.com/v1/responses", { method: "POST", redirect: "error",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(input), ...(options.signal ? { signal: options.signal } : {}) });
      // The transport streams SSE; relay each event as a reasoning pulse so the resilient gateway's idle/first-event
      // timer sees progress instead of aborting a live stream at 300s. Pulses carry no text and are never executable.
      const onEvent = options.onEvent;
      const pulse = onEvent ? async () => { await onEvent({ type: "reasoning_delta", modelCallId: request.modelCallId }); } : undefined;
      const completed = await readCompletedResponse(result, pulse);
      options.signal?.throwIfAborted();
      interpretPlanResponse(completed, true);
      const captured = await this.replay.capture(request.scope, request.conversationId, completed);
      options.signal?.throwIfAborted();
      return interpretPlanResponse(captured, true);
    } catch (error) { return failure(error, options.signal); }
  }
}
