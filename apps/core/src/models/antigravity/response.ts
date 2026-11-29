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

function ownSignature(part: ObjectValue): string | null {
  const value = part.thoughtSignature;
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Signature resolution, in order: the call's own signature; one Gemini put on an earlier part of the same response
 * (a thought or text part); a parallel sibling of an already signed call. A call with none of these used to fail the
 * whole step ("tool signature missing", seen repeatedly on 2026-11-27). It now still runs, but nothing is stored, so
 * history replays that call and its result as plain text, the same path calls from other providers take; no
 * functionCall or functionResponse without a valid signature is ever sent back to Google.
 */
async function toolCall(part: ObjectValue, scope: TrustedScope, conversationId: string,
  signatures: Pick<AntigravitySignatureStore, "save">, inherited: string | null, allowBatchSibling: boolean) {
  const fn = object(part.functionCall), signature = ownSignature(part) ?? inherited;
  const id = `agy-${randomUUID()}`;
  const call = parseToolCall({ id, name: fn.name, arguments: fn.args });
  const providerId = typeof fn.id === "string" ? fn.id : null;
  if (signature) {
    await signatures.save(scope, conversationId, id, JSON.stringify({ signature, providerId }));
    return { call, signed: true, usedInherited: ownSignature(part) === null };
  }
  if (allowBatchSibling) {
    await signatures.save(scope, conversationId, id, JSON.stringify({ signature: null, batchSibling: true, providerId }));
    return { call, signed: false, usedInherited: false };
  }
  console.log(JSON.stringify({ event: "antigravity_unsigned_call", tool: call.name }));
  return { call, signed: false, usedInherited: false };
}

function responseParts(raw: unknown) {
  const response = object(object(raw).response), candidates = response.candidates;
  if (!Array.isArray(candidates) || candidates.length !== 1) throw new Error("Invalid Antigravity candidate count");
  const candidate = object(candidates[0]);
  if (candidate.finishReason === "MAX_TOKENS") throw new Error("Antigravity response hit the output limit");
  if (candidate.finishReason !== "STOP") {
    const reason = typeof candidate.finishReason === "string" ? candidate.finishReason.replace(/[^A-Z_]/g, "").slice(0, 40) : "none";
    throw new Error(`Antigravity response incomplete or blocked (${reason})`);
  }
  const parts = object(candidate.content).parts;
  if (!Array.isArray(parts)) throw new Error("Invalid Antigravity content");
  return { response, parts };
}

type ToolCall = Awaited<ReturnType<typeof toolCall>>["call"];

/** Visible text and tool calls of the response's parts. A thought-signature belongs to exactly one call (see toolCall()). */
async function collectParts(parts: readonly unknown[], scope: TrustedScope, conversationId: string,
  signatures: Pick<AntigravitySignatureStore, "save">): Promise<{ text: string[]; calls: ToolCall[] }> {
  const text: string[] = [], calls: ToolCall[] = [];
  let hasSignedCall = false, pending: string | null = null;
  for (const rawPart of parts) {
    const part = object(rawPart);
    if (typeof part.text === "string" && !part.thought) text.push(part.text);
    if (part.functionCall !== undefined) {
      const saved = await toolCall(part, scope, conversationId, signatures, pending, hasSignedCall);
      if (saved.usedInherited) pending = null;
      if (saved.signed) hasSignedCall = true;
      calls.push(saved.call);
    } else if (ownSignature(part)) {
      pending = ownSignature(part);
    }
  }
  return { text, calls };
}

/** Never dispatch a partial, blocked or malformed response. Signature handling: see toolCall(). */
export async function interpretAntigravityResponse(raw: unknown, scope: TrustedScope, conversationId: string,
  signatures: Pick<AntigravitySignatureStore, "save">): Promise<Result> {
  const { response, parts } = responseParts(raw);
  const { text, calls } = await collectParts(parts, scope, conversationId, signatures);
  const content = parseContent(text.map(value => ({ type: "text", text: value })));
  if (!calls.length && !content.length) throw new Error("Antigravity response has no usable content");
  return { ok: true, decision: calls.length ? { kind: "tool_calls", calls, content } : { kind: "final", content }, usage: usage(response.usageMetadata) };
}
