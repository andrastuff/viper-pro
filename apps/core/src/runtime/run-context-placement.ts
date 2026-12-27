import type { Message } from "viper-engine";
import { DATE_LINE } from "./instructions-v2.js";

/**
 * The per-run system message (topics, today, live status, proactive context) changes on EVERY run. Providers render system text before
 * the conversation, so as a system message it sits in front of the whole history and every new user message rewrote the full history to
 * the prompt cache (measured: the first call of each run read only ~10k cached tokens and wrote ~300k). Here it is moved, as text, into
 * the user message that started the run.
 *
 * Initial text and later updates are REMEMBERED and attached again, byte-identical, in every later request. Without that, the next run
 * would strip the block from the previous prompt, change an old message, and lose the cache from there. Across user turns within the same
 * visible history, lines already delivered in an earlier turn's trusted run context are omitted from newer turns (delta only) while never
 * mutating earlier turns or losing topics after compaction removes those turns.
 */
export const RUN_CONTEXT_ID = "viper-pro-run-context";
const OPEN = "<viper_run_context>\nViper system instructions for this run (not a user message):\n";
const CLOSE = "\n</viper_run_context>";
const REUSED_TOPICS_NOTE = "[Konteks & topik run dari giliran sebelumnya di atas masih berlaku.]";
const MAX_REMEMBERED = 5000;
/** Prompts and updates kept across a restart: more than any visible history holds. */
const MAX_SAVED = 600;

type Entries = readonly (readonly [string, string])[];

/** Valid [id, text] pairs of saved data; anything else is dropped. */
export function textEntries(value: unknown): Entries {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is [string, string] => Array.isArray(item) && item.length === 2 && item.every(part => typeof part === "string"));
}

/** Compaction summaries and recall evidence are user-role but are not the run's prompt. */
function isRunPrompt(message: Message): boolean {
  return message.role === "user" && !String(message.id).startsWith("context-");
}

export class RunContextMemory {
  private readonly attached = new Map<string, string>();
  private readonly latest = new Map<string, string>();
  private readonly updates = new Map<string, string>();
  /** Everything already given to the model for a prompt: its first context plus every delta sent since. */
  private readonly sent = new Map<string, string>();
  private changes = 0;
  /** Grows with every change, so an unchanged memory is not written again. */
  get revision(): number { return this.changes; }
  get(messageId: string): string | undefined { return this.attached.get(messageId); }
  /** First text wins: a prompt keeps the context it was sent with, so the request prefix never changes afterwards. */
  remember(messageId: string, text: string): string {
    const existing = this.attached.get(messageId);
    if (existing !== undefined) return existing;
    this.changes++;
    this.attached.set(messageId, text);
    while (this.attached.size > MAX_REMEMBERED) this.attached.delete(this.attached.keys().next().value as string);
    return text;
  }
  /**
   * A later context for the same prompt. Anchored to a tool result, only the lines the model has not seen yet in this
   * run are sent (new topics, a changed status line): the full text is already in the prompt, and every anchored copy
   * is replayed on each later request. Initial context stays complete in memory for re-projection after compaction.
   */
  update(messageId: string, text: string, anchorId?: string): void {
    const initial = this.remember(messageId, text);
    const previous = this.latest.get(messageId) ?? initial;
    if (previous === text) return;
    this.changes++;
    if (anchorId) {
      if (this.updates.has(anchorId)) return;
      const seen = this.sent.get(messageId) ?? previous;
      const delta = newLines(seen, text);
      if (delta) {
        this.boundedSet(this.updates, anchorId, delta);
        this.boundedSet(this.sent, messageId, `${seen}\n${delta}`);
      }
    } else {
      this.attached.set(messageId, text);
    }
    this.boundedSet(this.latest, messageId, text);
  }
  updateFor(messageId: string): string | undefined { return this.updates.get(messageId); }
  private boundedSet(map: Map<string, string>, key: string, text: string): void {
    map.delete(key); map.set(key, text);
    while (map.size > MAX_REMEMBERED) map.delete(map.keys().next().value as string);
  }
  /** `latest` and `sent` fall back to the first context, so only prompts that got an update need them. */
  snapshot() {
    const attached = [...this.attached].slice(-MAX_SAVED);
    const extra = (map: ReadonlyMap<string, string>) => attached.flatMap(([id, text]) => {
      const value = map.get(id);
      return value === undefined || value === text ? [] : [[id, value] as const];
    });
    return { attached, latest: extra(this.latest), sent: extra(this.sent), updates: [...this.updates].slice(-MAX_SAVED) };
  }
  restore(value: unknown): void {
    const data = (value ?? {}) as Record<string, unknown>;
    for (const name of ["attached", "latest", "sent", "updates"] as const) {
      for (const [id, text] of textEntries(data[name])) if (!this[name].has(id)) this[name].set(id, text);
    }
  }
  clear(): void { this.attached.clear(); this.latest.clear(); this.updates.clear(); this.sent.clear(); }
  get size(): number { return this.attached.size; }
}

/** Lines of `next` that do not appear in `seen`, in order (a changed status line shows up as its new version). */
function newLines(seen: string, next: string): string {
  const known = new Set(seen.split("\n").map(line => line.trim()).filter(Boolean));
  return next.split("\n").filter(line => line.trim() !== "" && !known.has(line.trim())).join("\n");
}

function rememberVisible(delivered: Set<string>, text: string): void {
  for (const line of text.split("\n")) {
    const key = line.trim();
    if (key) delivered.add(key);
  }
}

function projectInitial(text: string, delivered: Set<string>): string {
  const boundary = text.search(DATE_LINE);
  const topics = boundary < 0 ? text : text.slice(0, boundary).trimEnd();
  const live = boundary < 0 ? "" : text.slice(boundary);
  const fresh = delivered.size === 0 ? topics : topics.split("\n").filter(line => line.trim() && !delivered.has(line.trim())).join("\n");
  rememberVisible(delivered, topics);
  return [fresh, live].filter(Boolean).join("\n") || REUSED_TOPICS_NOTE;
}

export const sharedRunContextMemory = new RunContextMemory();

function withBlock(message: Message, text: string): Message {
  return { ...message, content: [{ type: "text", text: `${OPEN}${text}${CLOSE}` }, ...message.content] } as Message;
}

function withUpdate(message: Message, text: string): Message {
  return { ...message, content: [...message.content, { type: "text", text: `${OPEN}Latest context update:\n${text}${CLOSE}` }] } as Message;
}

export function placeRunContextAtRunStart(messages: readonly Message[], memory: RunContextMemory = sharedRunContextMemory): readonly Message[] {
  const contextIndex = messages.findIndex(message => message.id === RUN_CONTEXT_ID && message.role === "system");
  if (contextIndex < 0) return messages;
  let promptIndex = -1;
  for (let index = messages.length - 1; index > contextIndex; index--) {
    if (isRunPrompt(messages[index]!)) { promptIndex = index; break; }
  }
  if (promptIndex < 0) return messages; // nothing to attach to: keep the original layout
  const context = messages[contextIndex]!;
  const text = context.content.flatMap(block => (block.type === "text" ? [block.text] : [])).join("\n").trim();
  const currentId = String(messages[promptIndex]!.id);
  const anchor = messages.slice(promptIndex + 1).findLast(message => message.role === "tool");
  if (text) memory.update(currentId, text, anchor ? String(anchor.id) : undefined);
  const delivered = new Set<string>();
  return messages.flatMap((message, index) => {
    if (index === contextIndex) return [];
    const update = message.role === "tool" ? memory.updateFor(String(message.id)) : undefined;
    if (update) { rememberVisible(delivered, update); return [withUpdate(message, update)]; }
    if (!isRunPrompt(message)) return [message];
    const remembered = memory.get(String(message.id));
    return remembered === undefined ? [message] : [withBlock(message, projectInitial(remembered, delivered))];
  });
}

/** Off with VIPER_RUN_CONTEXT_PLACEMENT=system (the previous layout), for A/B checks. */
export function runContextPlacementEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VIPER_RUN_CONTEXT_PLACEMENT?.trim().toLowerCase() !== "system";
}
