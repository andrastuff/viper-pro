import { randomUUID } from "node:crypto";
import { parseContent, parseToolCall } from "viper-engine";
import type { EngineModel, TrustedScope } from "viper-engine";
import type { AntigravitySignatureStore } from "./signatures.js";

type Result = Awaited<ReturnType<EngineModel["gateway"]["generate"]>>;
type Usage = Result["usage"];
type ObjectValue = Record<string, unknown>;
const unavailable: Usage = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };

function object(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Antigravity response");
  return value as ObjectValue;
}

function usage(value: unknown): Usage {
  if (!value) return unavailable;
  const row = object(value), input = row.promptTokenCount, output = row.candidatesTokenCount, total = row.totalTokenCount;
  if (![input, output, total].every(item => typeof item === "number" && Number.isSafeInteger(item) && item >= 0)) return unavailable;
  if ((total as number) < (input as number) + (output as number)) return unavailable;
  // Google totals may also include reasoning tokens; include them in output so run budgets are not understated.
  // cachedContentTokenCount is the part of the prompt served from Gemini's (implicit) context cache; it was dropped
  // before, so every Antigravity call showed a 0 % cache hit in viper_usage even when the provider reused the prefix.
  const cached = row.cachedContentTokenCount;
  const cacheReadTokens = typeof cached === "number" && Number.isSafeInteger(cached) && cached >= 0 && cached <= (input as number) ? cached : null;
  return { source: "provider", inputTokens: input as number, outputTokens: (total as number) - (input as number), totalTokens: total as number,
    ...(cacheReadTokens === null ? {} : { cacheReadTokens }) };
}

async function toolCall(part: ObjectValue, scope: TrustedScope, conversationId: string,
  signatures: Pick<AntigravitySignatureStore, "save">, allowBatchSibling: boolean) {
  const fn = object(part.functionCall), signature = part.thoughtSignature;
  const hasOwnSig = typeof signature === "string" && signature.length > 0;
  if (!hasOwnSig && !allowBatchSibling) throw new Error("Antigravity tool signature missing");
  const id = `agy-${randomUUID()}`;
  const call = parseToolCall({ id, name: fn.name, arguments: fn.args });
  const providerId = typeof fn.id === "string" ? fn.id : null;
  const meta = hasOwnSig ? { signature, providerId } : { signature: null, batchSibling: true, providerId };
  await signatures.save(scope, conversationId, id, JSON.stringify(meta));
  return { call, signed: hasOwnSig };
}

function responseParts(raw: unknown) {
  const response = object(object(raw).response), candidates = response.candidates;
  if (!Array.isArray(candidates) || candidates.length !== 1) throw new Error("Invalid Antigravity candidate count");
  const candidate = object(candidates[0]);
  if (candidate.finishReason !== "STOP") throw new Error("Antigravity response incomplete or blocked");
  const parts = object(candidate.content).parts;
  if (!Array.isArray(parts)) throw new Error("Invalid Antigravity content");
  return { response, parts };
}

/** Never dispatch a partial, blocked, malformed, or unsigned tool call. Parallel siblings inherit validity from the signed first call. */
export async function interpretAntigravityResponse(raw: unknown, scope: TrustedScope, conversationId: string,
  signatures: Pick<AntigravitySignatureStore, "save">): Promise<Result> {
  const { response, parts } = responseParts(raw);
  const text: string[] = [], calls = [];
  let hasSignedCall = false;
  for (const rawPart of parts) {
    const part = object(rawPart);
    if (typeof part.text === "string" && !part.thought) text.push(part.text);
    if (part.functionCall !== undefined) {
      const saved = await toolCall(part, scope, conversationId, signatures, hasSignedCall);
      if (saved.signed) hasSignedCall = true;
      calls.push(saved.call);
    }
  }
  const content = parseContent(text.map(value => ({ type: "text", text: value })));
  if (!calls.length && !content.length) throw new Error("Antigravity response has no usable content");
  return { ok: true, decision: calls.length ? { kind: "tool_calls", calls, content } : { kind: "final", content }, usage: usage(response.usageMetadata) };
}
