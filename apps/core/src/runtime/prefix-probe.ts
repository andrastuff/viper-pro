import { createHash } from "node:crypto";

/**
 * Diagnostic for prompt-cache misses. The provider cache only matches an exact PREFIX of the request, so the cost of a step is decided by
 * the FIRST message that differs from the previous request of the same run. This records, per model call, which message that was
 * (id, role, rewritten vs replaced), how much of the request sits before it, and whether the tool list changed. Read it through
 * `viper_usage` with a runId, next to the cache-write share of the same call. In memory only; it never affects a request.
 */
export interface PrefixChange {
  readonly modelCallId: string;
  readonly messages: number;
  /** first = no earlier request of this run seen; append = the previous request is an unchanged prefix (healthy); rewritten = same message id, new content; replaced = another message sits at that index (insertion, removal or compaction). */
  readonly change: "first" | "append" | "rewritten" | "replaced";
  readonly firstChangedIndex: number | null;
  readonly firstChangedId: string | null;
  readonly firstChangedRole: string | null;
  /** Share of the request (by serialized size) before the first changed message: roughly what the cache can still serve. */
  readonly prefixShare: number | null;
  readonly toolsChanged: boolean;
}

interface RunState { hashes: string[]; ids: string[]; sizes: number[]; toolsHash: string; changes: PrefixChange[] }
interface ProbeMessage { readonly id: string; readonly role: string }

const MAX_RUNS = 40;
const MAX_CHANGES = 400;
const digest = (text: string) => createHash("sha1").update(text).digest("base64");

export class PrefixProbe {
  private readonly runs = new Map<string, RunState>();

  observe(runId: string, modelCallId: string, messages: readonly ProbeMessage[], tools: unknown): void {
    const serialized = messages.map(message => JSON.stringify(message));
    const hashes = serialized.map(digest);
    const ids = messages.map(message => String(message.id));
    const sizes = serialized.map(text => text.length);
    const toolsHash = digest(JSON.stringify(tools ?? []));
    const previous = this.runs.get(runId);
    const change = previous ? compare(previous, { hashes, ids, sizes, toolsHash }, messages, modelCallId) : first(modelCallId, messages.length);
    const state: RunState = { hashes, ids, sizes, toolsHash, changes: [...(previous?.changes ?? []), change].slice(-MAX_CHANGES) };
    this.runs.delete(runId); // re-insert: Map order = recency
    this.runs.set(runId, state);
    while (this.runs.size > MAX_RUNS) this.runs.delete(this.runs.keys().next().value as string);
  }

  forRun(runId: string): readonly PrefixChange[] { return this.runs.get(runId)?.changes ?? []; }
  clear(): void { this.runs.clear(); }
}

function first(modelCallId: string, count: number): PrefixChange {
  return { modelCallId, messages: count, change: "first", firstChangedIndex: null, firstChangedId: null, firstChangedRole: null, prefixShare: null, toolsChanged: false };
}

function compare(previous: RunState, next: { hashes: string[]; ids: string[]; sizes: number[]; toolsHash: string }, messages: readonly ProbeMessage[], modelCallId: string): PrefixChange {
  const limit = Math.min(previous.hashes.length, next.hashes.length);
  let index = 0;
  while (index < limit && previous.hashes[index] === next.hashes[index]) index++;
  const toolsChanged = previous.toolsHash !== next.toolsHash;
  if (index === previous.hashes.length) {
    return { modelCallId, messages: messages.length, change: "append", firstChangedIndex: null, firstChangedId: null, firstChangedRole: null,
      prefixShare: next.hashes.length === index ? 1 : share(next.sizes, index), toolsChanged };
  }
  const message = messages[index];
  return { modelCallId, messages: messages.length, change: previous.ids[index] === next.ids[index] ? "rewritten" : "replaced", firstChangedIndex: index,
    firstChangedId: message ? String(message.id) : null, firstChangedRole: message ? String(message.role) : null, prefixShare: share(next.sizes, index), toolsChanged };
}

function share(sizes: readonly number[], index: number): number {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total === 0) return 1;
  return Math.round((sizes.slice(0, index).reduce((sum, size) => sum + size, 0) / total) * 1000) / 1000;
}

export const sharedPrefixProbe = new PrefixProbe();
