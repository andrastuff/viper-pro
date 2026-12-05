import { parseContent, parseToolCall } from "viper-engine";
import type { EngineModel } from "viper-engine";

type Result = Awaited<ReturnType<EngineModel["gateway"]["generate"]>>;
type ObjectValue = Record<string, unknown>;
const unknownUsage: Result["usage"] = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };

function object(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Responses API result");
  return value as ObjectValue;
}

function safeCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function cachedInputTokens(row: ObjectValue, input: number): number | undefined {
  const details = row.input_tokens_details;
  if (!details || typeof details !== "object" || Array.isArray(details)) return undefined;
  const cached = safeCount((details as ObjectValue).cached_tokens);
  return cached !== undefined && cached <= input ? cached : undefined;
}

function usage(value: unknown): Result["usage"] {
  if (!value) return unknownUsage;
  const row = object(value), input = safeCount(row.input_tokens), output = safeCount(row.output_tokens), total = safeCount(row.total_tokens);
  if (input === undefined || output === undefined || total === undefined || total < input + output) return unknownUsage;
  const cacheReadTokens = cachedInputTokens(row, input);
  return {
    source: "provider", inputTokens: input, outputTokens: output, totalTokens: total,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
  };
}

function call(item: ObjectValue) {
  if (item.namespace !== undefined && item.namespace !== "viper") throw new Error("Unexpected tool namespace");
  if (typeof item.arguments !== "string") throw new Error("Invalid tool arguments");
  let args: unknown;
  try { args = JSON.parse(item.arguments); } catch { throw new Error("Invalid tool arguments"); }
  return parseToolCall({ id: item.call_id, name: item.name, arguments: args });
}

function messageText(item: ObjectValue): string[] {
  if (!Array.isArray(item.content)) return [];
  const texts: string[] = [];
  for (const raw of item.content) {
    const part = object(raw);
    if (part.type === "output_text" && typeof part.text === "string") texts.push(part.text);
    if (part.type === "refusal") throw new Error("Response refused");
  }
  return texts;
}

function parseOutput(output: unknown[]) {
  const texts: string[] = [], calls = [];
  for (const raw of output) {
    const item = object(raw);
    if (item.type === "function_call") calls.push(call(item));
    if (item.type === "message") texts.push(...messageText(item));
  }
  return { texts, calls };
}

/** Do not expose incomplete responses or partial tool arguments to the executor. */
export function interpretPlanResponse(value: unknown, replayCaptured = false): Result {
  const response = object(value);
  if (response.status !== "completed" || !Array.isArray(response.output)) throw new Error("Response did not complete");
  const { texts, calls } = parseOutput(response.output);
  if (calls.length && !replayCaptured && response.output.some(raw => object(raw).type === "reasoning")) {
    throw new Error("Reasoning replay is not supported yet");
  }
  const content = parseContent(texts.map(value => ({ type: "text", text: value })));
  if (!calls.length && !content.length) throw new Error("Empty response");
  return { ok: true, decision: calls.length ? { kind: "tool_calls", calls, content } : { kind: "final", content }, usage: usage(response.usage) };
}
