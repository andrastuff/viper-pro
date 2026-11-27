import { parseContent, parseToolCall } from "viper-engine";
import type { EngineModel } from "viper-engine";

type Result = Awaited<ReturnType<EngineModel["gateway"]["generate"]>>;
type ObjectValue = Record<string, unknown>;
const unknownUsage: Result["usage"] = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };

function object(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Responses API result");
  return value as ObjectValue;
}

function usage(value: unknown): Result["usage"] {
  if (!value) return unknownUsage;
  const row = object(value), input = row.input_tokens, output = row.output_tokens, total = row.total_tokens;
  if (![input, output, total].every(item => Number.isSafeInteger(item) && Number(item) >= 0)) return unknownUsage;
  if (Number(total) < Number(input) + Number(output)) return unknownUsage;
  return { source: "provider", inputTokens: Number(input), outputTokens: Number(output), totalTokens: Number(total) };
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
