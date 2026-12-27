import type { Message } from "viper-engine";

// Only reuse a summary when both its excerpt and its first retained message match.
const MAX_CONVERSATIONS = 200;
const MAX_SAVED = 50;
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

function isSummary(value: unknown): value is Message {
  const message = value as Partial<Message> | null | undefined;
  return message?.role === "user" && String(message.id).startsWith("context-") && Array.isArray(message.content)
    && message.content.length === 1 && message.content[0]?.type === "text" && typeof message.content[0].text === "string";
}

export class CompactionStabilizer {
  private readonly summaries = new Map<string, Snapshot>();
  private changes = 0;
  get revision(): number { return this.changes; }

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
    this.changes++;
    this.summaries.delete(conversationId);
    this.summaries.set(conversationId, { key, message: summary });
    if (this.summaries.size > MAX_CONVERSATIONS) this.summaries.delete(this.summaries.keys().next().value!);
    return messages;
  }

  snapshot() { return [...this.summaries].slice(-MAX_SAVED); }

  /** Only well-formed summaries are taken; apply() still compares the key with the live summary before using one. */
  restore(value: unknown): void {
    if (!Array.isArray(value)) return;
    for (const item of value.slice(-MAX_SAVED)) {
      if (!Array.isArray(item) || typeof item[0] !== "string" || this.summaries.has(item[0])) continue;
      const saved = item[1] as Partial<Snapshot> | null;
      if (typeof saved?.key !== "string" || !isSummary(saved.message)) continue;
      this.summaries.set(item[0], { key: saved.key, message: saved.message });
    }
  }

  clear() { this.summaries.clear(); }
}

export const sharedCompactionStabilizer = new CompactionStabilizer();

export function compactionStabilizerEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VIPER_COMPACTION_STABILIZER?.trim().toLowerCase() !== "off";
}
