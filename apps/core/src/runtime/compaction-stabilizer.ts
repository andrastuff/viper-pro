import type { Message } from "viper-engine";

// Only reuse a summary when both its excerpt and its first retained message match.
const MAX_CONVERSATIONS = 200;
interface Snapshot { readonly key: string; readonly message: Message; }

function summaryKey(summary: Message, boundary: Message): string | undefined {
  if (summary.content.length !== 1 || summary.content[0]?.type !== "text") return undefined;
  try {
    const data = JSON.parse(summary.content[0].text) as Record<string, unknown>;
    if (data.kind !== "historical_excerpts_v1" || typeof data.excerpt !== "string") return undefined;
    const { sourceDigest: _digest, ...payload } = data;
    return JSON.stringify([boundary.id, payload]);
  } catch {
    return undefined;
  }
}

export class CompactionStabilizer {
  private readonly summaries = new Map<string, Snapshot>();

  apply(conversationId: string, messages: readonly Message[]): readonly Message[] {
    const index = messages.findIndex(message => message.role === "user" && String(message.id).startsWith("context-"));
    const summary = messages[index];
    const boundary = messages[index + 1];
    if (!summary || !boundary) return messages;
    const key = summaryKey(summary, boundary);
    if (key === undefined) return messages;
    const previous = this.summaries.get(conversationId);
    if (previous?.key === key) {
      return messages.map((message, i) => i === index ? previous.message : message);
    }
    this.summaries.delete(conversationId);
    this.summaries.set(conversationId, { key, message: summary });
    if (this.summaries.size > MAX_CONVERSATIONS) this.summaries.delete(this.summaries.keys().next().value!);
    return messages;
  }

  clear() { this.summaries.clear(); }
}

export const sharedCompactionStabilizer = new CompactionStabilizer();

export function compactionStabilizerEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VIPER_COMPACTION_STABILIZER?.trim().toLowerCase() !== "off";
}
