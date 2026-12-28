import { createHash } from "node:crypto";

/** One finished run from the engine ledger; times are epoch milliseconds. */
export interface RunRow {
  readonly id: string;
  readonly parentRunId: string | undefined;
  readonly rootRunId: string | undefined;
  readonly conversationId: string;
  readonly status: string;
  readonly agentProfile: string | undefined;
  readonly startMs: number;
  readonly endMs: number;
}
export interface ModelCallRow {
  readonly id: string;
  readonly provider: string;
  readonly model: string;
  readonly outcome: string;
  readonly failureCode: string | undefined;
  readonly inputTokens: number | undefined;
  readonly outputTokens: number | undefined;
  readonly cacheReadTokens: number | undefined;
  readonly startMs: number;
  readonly endMs: number;
}
export interface ToolAttemptRow {
  readonly toolCallId: string;
  readonly attempt: number;
  readonly toolName: string;
  readonly resultKind: string;
  readonly startMs: number;
  readonly endMs: number;
}

type AttributeValue = string | number | undefined;
const SPAN_KIND_INTERNAL = 1, SPAN_KIND_CLIENT = 3, STATUS_ERROR = 2;

/** IDs derive from ledger IDs, so sending a run twice yields the same spans and sub-agent runs join their parent's trace. */
const hexId = (seed: string, bytes: number) => createHash("sha256").update(seed).digest("hex").slice(0, bytes * 2);
const runSpanId = (runId: string) => hexId(`run:${runId}`, 8);
const nanos = (ms: number) => `${Math.trunc(ms)}000000`;

function attributes(values: Readonly<Record<string, AttributeValue>>) {
  return Object.entries(values).flatMap(([key, value]) => value === undefined ? []
    : [{ key, value: typeof value === "number" ? { intValue: String(value) } : { stringValue: value } }]);
}

interface SpanInput {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId: string | undefined;
  readonly name: string;
  readonly kind: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly error: string | undefined;
  readonly values: Readonly<Record<string, AttributeValue>>;
}

function span(input: SpanInput) {
  return {
    traceId: input.traceId, spanId: input.spanId, ...(input.parentSpanId ? { parentSpanId: input.parentSpanId } : {}),
    name: input.name, kind: input.kind,
    startTimeUnixNano: nanos(input.startMs), endTimeUnixNano: nanos(Math.max(input.startMs, input.endMs)),
    attributes: attributes({ ...input.values, "error.type": input.error }),
    ...(input.error ? { status: { code: STATUS_ERROR } } : {}),
  };
}

/** OpenTelemetry GenAI spans of one run. Metadata only: never prompts, tool arguments, results or error text. */
export function runSpans(run: RunRow, modelCalls: readonly ModelCallRow[], tools: readonly ToolAttemptRow[]) {
  const traceId = hexId(`trace:${run.rootRunId ?? run.id}`, 16), parentSpanId = runSpanId(run.id);
  return [
    span({ traceId, spanId: parentSpanId, parentSpanId: run.parentRunId ? runSpanId(run.parentRunId) : undefined,
      name: "invoke_agent", kind: SPAN_KIND_INTERNAL, startMs: run.startMs, endMs: run.endMs,
      error: run.status === "failed" ? "run_failed" : undefined,
      values: { "gen_ai.operation.name": "invoke_agent", "gen_ai.conversation.id": run.conversationId,
        "gen_ai.agent.name": run.agentProfile, "viper.run.id": run.id, "viper.run.status": run.status } }),
    ...modelCalls.map(call => span({ traceId, spanId: hexId(`model:${call.id}`, 8), parentSpanId,
      name: `chat ${call.model}`, kind: SPAN_KIND_CLIENT, startMs: call.startMs, endMs: call.endMs,
      error: call.outcome === "failed" ? call.failureCode ?? "model_call_failed" : undefined,
      values: { "gen_ai.operation.name": "chat", "gen_ai.provider.name": call.provider, "gen_ai.request.model": call.model,
        "gen_ai.usage.input_tokens": call.inputTokens, "gen_ai.usage.output_tokens": call.outputTokens,
        "gen_ai.usage.cache_read.input_tokens": call.cacheReadTokens } })),
    ...tools.map(tool => span({ traceId, spanId: hexId(`tool:${run.id}:${tool.toolCallId}:${tool.attempt}`, 8), parentSpanId,
      name: `execute_tool ${tool.toolName}`, kind: SPAN_KIND_INTERNAL, startMs: tool.startMs, endMs: tool.endMs,
      error: tool.resultKind === "succeeded" ? undefined : `tool_${tool.resultKind}`,
      values: { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": tool.toolName,
        "gen_ai.tool.call.id": tool.toolCallId, "viper.tool.attempt": tool.attempt } })),
  ];
}

/** OTLP/HTTP JSON body for POST /v1/traces. */
export function traceRequest(serviceName: string, spans: readonly ReturnType<typeof span>[]) {
  return { resourceSpans: [{ resource: { attributes: attributes({ "service.name": serviceName }) },
    scopeSpans: [{ scope: { name: "viper-pro.ledger" }, spans }] }] };
}
