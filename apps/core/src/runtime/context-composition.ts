import type { EngineModel } from "viper-engine";

type Request = Parameters<EngineModel["gateway"]["generate"]>[0];
type Category = "system" | "tools" | "summary" | "history" | "toolOutput" | "media";
type Sizes = Record<Category, number>;
type MessageLengths = ReadonlyMap<object, number>;
interface Previous { runId: string; at: number }

function assumedCacheTtl(provider: string | undefined): number | null {
  if (provider !== "anthropic" || process.env.VIPER_MODEL_PROMPT_CACHE?.trim().toLowerCase() === "false") return null;
  return process.env.VIPER_MODEL_PROMPT_CACHE_TTL?.trim().toLowerCase() === "1h" ? 3_600_000 : 300_000;
}

function summaryBoundary(request: Request) {
  const index = request.messages.findIndex(message => message.role === "user" && String(message.id).startsWith("context-"));
  return index >= 0 ? request.messages[index + 1]?.id : undefined;
}

/** Approximate text size only. Media is counted separately because encoded bytes are not provider tokens. */
export function contextComposition(request: Request, lengths?: MessageLengths): Sizes {
  const sizes: Sizes = { system: 0, tools: JSON.stringify(request.tools).length, summary: 0, history: 0, toolOutput: 0, media: 0 };
  for (const message of request.messages) {
    const category: Category = message.role === "system" ? "system" : message.role === "tool" ? "toolOutput"
      : String(message.id).startsWith("context-") ? "summary" : "history";
    const length = lengths?.get(message);
    if (length !== undefined && !message.content.some(block => block.type === "image" || block.type === "audio")) {
      sizes[category] += length;
      continue;
    }
    const content = message.content.map(block => {
      if (block.type !== "image" && block.type !== "audio") return block;
      sizes.media++;
      return { type: block.type };
    });
    sizes[category] += JSON.stringify({ ...message, content }).length;
  }
  return sizes;
}

const TOOL_COMPACTED = /^\[Tool output compacted \(\d+ bytes omitted\)\]/;
const ASSISTANT_COMPACTED = "[Assistant text compacted]";

/** Counts only (no content): shows whether earlier compaction survived from one call to the next. */
export function compactionShape(request: Request, lengths?: MessageLengths) {
  let toolMessages = 0, compactedTools = 0, compactedAssistants = 0, uncompactedToolBytes = 0;
  const largest: number[] = [];
  for (const message of request.messages) {
    const texts = message.content.map(block => (block.type === "text" ? block.text : ""));
    if (message.role === "tool") {
      toolMessages++;
      if (texts.some(text => TOOL_COMPACTED.test(text))) { compactedTools++; continue; }
      // Subtract the envelope, adding back the two characters occupied by [].
      const length = lengths?.get(message);
      const bytes = length === undefined ? JSON.stringify(message.content).length
        : length - JSON.stringify({ ...message, content: [] }).length + 2;
      uncompactedToolBytes += bytes;
      largest.push(bytes);
    } else if (message.role === "assistant" && texts.includes(ASSISTANT_COMPACTED)) compactedAssistants++;
  }
  largest.sort((a, b) => b - a);
  return { messages: request.messages.length, toolMessages, compactedTools, compactedAssistants, uncompactedToolBytes, largestToolBytes: largest.slice(0, 3) };
}

/** Records timing facts, not the provider's unobservable cache-expiry decision. */
export class CompositionTracker {
  private readonly previous = new Map<string, Previous>();

  private key(scope: Request["scope"], conversationId: Request["conversationId"], provider: string | undefined, model: string) {
    return JSON.stringify([scope.actorId, scope.appId, scope.tenantId ?? "", conversationId, provider, model]);
  }

  record(request: Request, provider: string | undefined, now = Date.now(), lengths?: MessageLengths) {
    const key = this.key(request.scope, request.conversationId, provider, request.model);
    const previous = this.previous.get(key);
    const boundary = summaryBoundary(request);
    this.previous.delete(key);
    this.previous.set(key, { runId: String(request.runId), at: now });
    if (this.previous.size > 500) this.previous.delete(this.previous.keys().next().value!);
    const composition = contextComposition(request, lengths);
    const { media, ...characters } = composition;
    const estimatedTokens = Object.fromEntries(Object.entries(characters).map(([category, size]) => [category, Math.ceil(size / 4)]));
    const ttl = assumedCacheTtl(provider);
    return { event: "viper_context_composition", runId: request.runId, modelCallId: request.modelCallId,
      provider, model: request.model, estimatedTokens, mediaBlocks: media, approximation: "characters/4",
      boundaryMessageId: boundary ?? null, shape: compactionShape(request, lengths),
      previousCallAgeMs: previous ? Math.max(0, now - previous.at) : null,
      newRun: previous ? previous.runId !== String(request.runId) : null,
      assumedTtlMs: ttl, gapExceedsTtl: previous && ttl ? now - previous.at > ttl : null };
  }
}

export const sharedCompositionTracker = new CompositionTracker();
