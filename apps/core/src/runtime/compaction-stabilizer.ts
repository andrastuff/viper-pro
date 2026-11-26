import type { Message } from "viper-engine";

/**
 * The engine compacts long histories into one synthetic `context-<digest>` summary message placed right after the system messages, i.e. in
 * front of the whole conversation. Two engine properties make that summary different on (nearly) every request, so the provider prompt
 * cache can serve only the ~10k tokens before it (measured: ~340k tokens rewritten per step):
 *  - it covers the MINIMUM number of messages that fits, so the cut moves one turn further at almost every step;
 *  - its digest includes the run id, so even an unchanged cut gets a new id and text in every new run.
 * The engine is a vendored package, so this is fixed on the way out: per conversation the summary and the cut are FROZEN, and only move in
 * jumps. A request is never larger than what the engine prepared (only more old messages are left out), the current run's prompt is never
 * cut, and every cut starts on a message that keeps tool calls and results paired.
 */
export const JUMP_SHARE = 0.15;
const MAX_CONVERSATIONS = 200;

interface Frozen { readonly summary: Message; readonly boundaryId: string }

const isSummary = (message: Message) => message.role === "user" && String(message.id).startsWith("context-");
const isRunPrompt = (message: Message) => message.role === "user" && !isSummary(message);
/** A cut may start at an assistant message or a run prompt, never at a tool result (that would orphan it from its call). */
const isBoundary = (message: Message) => message.role === "assistant" || isRunPrompt(message);
const size = (message: Message) => JSON.stringify(message).length;

export class CompactionStabilizer {
  private readonly frozen = new Map<string, Frozen>();

  apply(conversationId: string, messages: readonly Message[]): readonly Message[] {
    const summaryIndex = messages.findIndex(isSummary);
    if (summaryIndex < 0) { this.frozen.delete(conversationId); return messages; } // history fits: nothing compacted
    const firstKept = summaryIndex + 1;
    let lastPrompt = -1;
    for (let index = messages.length - 1; index >= firstKept; index--) if (isRunPrompt(messages[index]!)) { lastPrompt = index; break; }
    const limit = lastPrompt >= 0 ? lastPrompt : messages.length - 1;
    const state = this.frozen.get(conversationId);
    if (state) {
      const boundary = messages.findIndex((message, index) => index >= firstKept && message.id === state.boundaryId);
      if (boundary >= firstKept && boundary <= limit) return compose(messages, summaryIndex, state.summary, boundary);
    }
    return this.refreeze(conversationId, messages, summaryIndex, firstKept, limit);
  }

  private refreeze(conversationId: string, messages: readonly Message[], summaryIndex: number, firstKept: number, limit: number) {
    const tail = messages.slice(firstKept).reduce((total, message) => total + size(message), 0);
    let boundary = firstKept;
    let dropped = 0;
    for (let index = firstKept; index <= limit; index++) {
      if (dropped >= tail * JUMP_SHARE && isBoundary(messages[index]!)) { boundary = index; break; }
      if (index === limit && isBoundary(messages[index]!)) boundary = index; // could not reach the full jump: cut as far as allowed
      dropped += size(messages[index]!);
    }
    if (!isBoundary(messages[boundary]!)) boundary = firstKept; // engine's own cut is always valid
    const extra = boundary - firstKept;
    const original = messages[summaryIndex]!;
    const summary = extra === 0 ? original : { ...original, content: [...original.content, { type: "text",
      text: `[+${extra} pesan lebih baru juga dikeluarkan dari konteks agar prompt cache stabil; isinya tetap ada di riwayat percakapan.]` }] } as Message;
    const boundaryId = String(messages[boundary]!.id);
    this.frozen.delete(conversationId);
    this.frozen.set(conversationId, { summary, boundaryId });
    while (this.frozen.size > MAX_CONVERSATIONS) this.frozen.delete(this.frozen.keys().next().value as string);
    return compose(messages, summaryIndex, summary, boundary);
  }

  clear() { this.frozen.clear(); }
}

function compose(messages: readonly Message[], summaryIndex: number, summary: Message, boundary: number): readonly Message[] {
  return [...messages.slice(0, summaryIndex), summary, ...messages.slice(boundary)];
}

export const sharedCompactionStabilizer = new CompactionStabilizer();

/** Off with VIPER_COMPACTION_STABILIZER=off (the engine's layout unchanged), for A/B checks. */
export function compactionStabilizerEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VIPER_COMPACTION_STABILIZER?.trim().toLowerCase() !== "off";
}
