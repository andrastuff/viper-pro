import type { ContentBlock, EngineModel, Message } from "viper-engine";
import type { ChatGptReplayStore } from "./replay.js";

type Request = Parameters<EngineModel["gateway"]["generate"]>[0];
type Item = Record<string, unknown>;

function text(blocks: readonly ContentBlock[]): string {
  return blocks.map(block => {
    if (block.type === "text") return block.text;
    if (block.type === "json") return JSON.stringify(block.data);
    throw new Error("ChatGPT plan adapter does not yet support media");
  }).join("\n");
}

function historyItem(message: Message): Item[] {
  if (message.role === "system") return [];
  if (message.role === "tool") return [{ type: "function_call_output", call_id: message.toolCallId,
    output: JSON.stringify({ outcome: message.outcome, content: text(message.content) }) }];
  const value = text(message.content);
  if (message.role === "user") return [{ role: "user", content: value }];
  const assistant = message as Extract<Message, { role: "assistant" }>;
  return [...(value ? [{ role: "assistant", content: value }] : []), ...(assistant.toolCalls ?? []).map(call => ({
    type: "function_call", call_id: call.id, name: call.name, namespace: "viper", arguments: JSON.stringify(call.arguments),
  }))];
}

/** ChatGPT plan requires stateless streamed Responses; model execution stays in Viper. */
export function createPlanRequest(request: Request): Item {
  if (request.responseSchema) throw new Error("ChatGPT plan structured output is not supported by this adapter");
  const instructions = request.messages.filter(message => message.role === "system").map(message => text(message.content)).join("\n\n");
  const tools = request.tools.map(tool => ({ type: "function", name: tool.name, description: tool.description ?? "",
    parameters: tool.inputSchema, strict: false }));
  return { model: request.model, input: request.messages.flatMap(historyItem), store: false, stream: true,
    ...(instructions ? { instructions } : {}),
    ...(tools.length ? { tools: [{ type: "namespace", name: "viper", description: "Tools controlled by Viper", tools }] } : {}) };
}

/** Restore provider output exactly for tool turns while retaining Viper's canonical user/tool history. */
export async function createReplayPlanRequest(request: Request, replay: Pick<ChatGptReplayStore, "load">): Promise<Item> {
  const body = createPlanRequest(request), input: Item[] = [];
  for (const message of request.messages) input.push(...await replayMessage(message, request, replay));
  return { ...body, input };
}

async function replayMessage(message: Message, request: Request, replay: Pick<ChatGptReplayStore, "load">): Promise<Item[]> {
  if (message.role === "assistant" && message.toolCalls?.length) {
    const items = await replayAssistant(message, request, replay);
    if (items) return items;
  }
  if (message.role === "tool") {
    const record = await replay.load(request.scope, request.conversationId, message.toolCallId);
    if (record) {
      const mapping = record.mapping.find(item => item.local === message.toolCallId);
      if (!mapping?.original) throw new Error("ChatGPT replay mismatch");
      return [{ type: "function_call_output", call_id: mapping.original,
        output: JSON.stringify({ outcome: message.outcome, content: text(message.content) }) }];
    }
  }
  return historyItem(message);
}

async function replayAssistant(message: Extract<Message, { role: "assistant" }>, request: Request, replay: Pick<ChatGptReplayStore, "load">) {
  const calls = message.toolCalls ?? [];
  const record = await replay.load(request.scope, request.conversationId, calls[0]!.id);
  if (!record) return undefined;
  const originals = new Map(record.mapping.map(item => [item.local, item.original]));
  const kept = new Set(calls.map(call => {
    const original = originals.get(call.id);
    if (!original) throw new Error("ChatGPT replay mismatch");
    return original;
  }));
  const output = record.output as Item[];
  // searchAlone strips extra batched calls around tool search; drop unexecuted function_call items so replay stays 1:1 with tool outputs.
  return kept.size === record.mapping.length ? output
    : output.filter(item => item.type !== "function_call" || (typeof item.call_id === "string" && kept.has(item.call_id)));
}
