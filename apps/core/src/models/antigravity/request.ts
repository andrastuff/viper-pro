import type { ContentBlock, EngineModel, Message, ToolCall } from "viper-engine";
import type { AntigravitySignatureStore } from "./signatures.js";
import { sanitizeSchema } from "./schema.js";

type Request = Parameters<EngineModel["gateway"]["generate"]>[0];
type ObjectValue = Record<string, unknown>;
type Signatures = Pick<AntigravitySignatureStore, "load"> & { readonly loadMany?: AntigravitySignatureStore["loadMany"] };

function text(block: ContentBlock): string {
  if (block.type === "text") return block.text;
  if (block.type === "json") return JSON.stringify(block.data);
  return `[${block.type}: ${block.source.mediaType}]`;
}

function contentPart(block: ContentBlock): ObjectValue {
  if (block.type === "text") return { text: block.text };
  if (block.type === "json") return { text: JSON.stringify(block.data) };
  if (block.source.kind === "inline") {
    return { inlineData: { mimeType: block.source.mediaType, data: block.source.data } };
  }
  return { fileData: { mimeType: block.source.mediaType, fileUri: block.source.uri } };
}

function body(message: Message): string { return message.content.map(text).join("\n"); }

function parseJsonObject(stored: string): ObjectValue {
  try {
    const raw: unknown = JSON.parse(stored);
    if (raw && typeof raw === "object") return raw as ObjectValue;
  } catch { /* fall through */ }
  throw new Error("Invalid Antigravity tool metadata");
}

function parseToolMeta(stored: string) {
  const { signature, batchSibling, providerId } = parseJsonObject(stored);
  const sig = typeof signature === "string" ? signature : "";
  const validSibling = signature === null && batchSibling === true;
  if ((!sig && !validSibling) || (providerId !== null && typeof providerId !== "string")) {
    throw new Error("Invalid Antigravity tool metadata");
  }
  return { signature: sig || null, providerId };
}

function collectCallIds(messages: readonly Message[]): string[] {
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.role === "assistant") {
      for (const call of message.toolCalls ?? []) ids.add(call.id);
    } else if (message.role === "tool") {
      ids.add(message.toolCallId);
    }
  }
  return [...ids];
}

async function prefetchSignatures(request: Request, signatures: Signatures): Promise<Map<string, string | null>> {
  const ids = collectCallIds(request.messages);
  if (!ids.length) return new Map();
  if (signatures.loadMany) {
    const loaded = await signatures.loadMany(request.scope, request.conversationId, ids);
    return new Map(ids.map(id => [id, loaded.get(id) ?? null]));
  }
  const entries = await Promise.all(ids.map(async id => [id, await signatures.load(request.scope, request.conversationId, id)] as const));
  return new Map(entries);
}

function toolPart(call: ToolCall, sigMap: ReadonlyMap<string, string | null>): ObjectValue {
  const stored = sigMap.get(call.id) ?? null;
  // Calls Antigravity did not produce (engine-synthesized, other providers) have no signature: replay them as text.
  if (!stored) return { text: `[tool call ${call.name} ${JSON.stringify(call.arguments).slice(0, 4000)}]` };
  const meta = parseToolMeta(stored);
  const fnCall = { name: call.name, args: call.arguments, ...(meta.providerId ? { id: meta.providerId } : {}) };
  return meta.signature ? { functionCall: fnCall, thoughtSignature: meta.signature } : { functionCall: fnCall };
}

function assistantParts(message: Extract<Message, { role: "assistant" }>, sigMap: ReadonlyMap<string, string | null>) {
  const value = body(message);
  return [...(value ? [{ text: value }] : []), ...(message.toolCalls ?? []).map(call => toolPart(call, sigMap))];
}

function toolNames(messages: readonly Message[]) {
  const names = new Map<string, string>();
  for (const message of messages) if (message.role === "assistant") for (const call of message.toolCalls ?? []) names.set(call.id, call.name);
  return names;
}

function providerIdFrom(stored: string): string | undefined {
  const metadata: unknown = JSON.parse(stored);
  const providerId = metadata && typeof metadata === "object" ? Reflect.get(metadata, "providerId") : undefined;
  if (providerId !== null && typeof providerId !== "string") throw new Error("Invalid Antigravity tool metadata");
  return providerId ?? undefined;
}

function toolResultContent(message: Extract<Message, { role: "tool" }>, sigMap: ReadonlyMap<string, string | null>, names: Map<string, string>) {
  const name = names.get(message.toolCallId);
  const stored = name ? sigMap.get(message.toolCallId) : undefined;
  if (!name || !stored) return { role: "user", parts: [{ text: `[tool result ${name ?? "unknown"} ${message.outcome}]\n${body(message)}` }] };
  const id = providerIdFrom(stored);
  return { role: "user", parts: [{ functionResponse: { name, ...(id ? { id } : {}),
    response: { outcome: message.outcome, output: body(message) } } }] };
}

function content(message: Message, sigMap: ReadonlyMap<string, string | null>, names: Map<string, string>) {
  if (message.role === "assistant") return { role: "model", parts: assistantParts(message, sigMap) };
  if (message.role === "tool") return toolResultContent(message, sigMap, names);
  const parts = message.content.map(contentPart);
  return { role: "user", parts: parts.length ? parts : [{ text: "" }] };
}

export type AntigravityEffort = "low" | "medium" | "high";

const THINKING_BUDGETS: Readonly<Record<AntigravityEffort, number>> = {
  low: 1024,
  medium: 8192,
  high: 24576,
};

/** Canonical Viper history stays authoritative; unknown provider signatures fail closed. */
export async function toAntigravityRequest(request: Request, signatures: Signatures, effort?: AntigravityEffort): Promise<ObjectValue> {
  if (request.responseSchema) throw new Error("Antigravity structured output is not yet supported");
  const names = toolNames(request.messages), systems = request.messages.filter(message => message.role === "system").map(body);
  const messages = request.messages.filter(message => message.role !== "system");
  const sigMap = await prefetchSignatures(request, signatures);
  const contents = messages.map(message => content(message, sigMap, names));
  const generationConfig: ObjectValue = {
    maxOutputTokens: request.maxOutputTokens,
    ...(effort ? { thinkingConfig: { thinkingBudget: THINKING_BUDGETS[effort] } } : {}),
  };
  return { contents, ...(systems.length ? { systemInstruction: { parts: [{ text: systems.join("\n\n") }] } } : {}),
    ...(request.tools.length ? { tools: [{ functionDeclarations: request.tools.map(tool => ({ name: tool.name,
      ...(tool.description ? { description: tool.description } : {}), parameters: sanitizeSchema(tool.inputSchema) })) }] } : {}),
    generationConfig };
}
