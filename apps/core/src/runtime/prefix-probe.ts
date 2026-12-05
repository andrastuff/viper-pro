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
  /** Which tools appeared / disappeared (max 8 names each), or `order` when only their order changed. Empty when the list is unchanged. */
  readonly toolsAdded: readonly string[];
  readonly toolsRemoved: readonly string[];
  readonly toolsReordered: boolean;
  /** Tools present before and after whose definition (description/schema) changed, max 8: names alone cannot explain a tools break. */
  readonly toolsModified: readonly string[];
  /** Serialized size of the first changed message before and after: tells a note appended to it from a full rewrite. */
  readonly changedSize: { readonly before: number; readonly after: number } | null;
}

interface Snapshot { hashes: string[]; ids: string[]; sizes: number[]; toolsHash: string; toolNames: string[]; toolHashes: Map<string, string> }
interface RunState extends Snapshot { changes: PrefixChange[] }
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
    const list: readonly unknown[] = Array.isArray(tools) ? tools : [];
    const toolNames = list.map(tool => String((tool as { name?: unknown } | null)?.name ?? ""));
    const toolHashes = new Map(list.map((tool, index) => [toolNames[index]!, digest(JSON.stringify(tool))]));
    const snapshot: Snapshot = { hashes, ids, sizes, toolsHash, toolNames, toolHashes };
    const previous = this.runs.get(runId);
    const change = previous ? compare(previous, snapshot, messages, modelCallId) : first(modelCallId, messages.length);
    const state: RunState = { ...snapshot, changes: [...(previous?.changes ?? []), change].slice(-MAX_CHANGES) };
    logBreak(runId, change);
    this.runs.delete(runId); // re-insert: Map order = recency
    this.runs.set(runId, state);
    while (this.runs.size > MAX_RUNS) this.runs.delete(this.runs.keys().next().value as string);
  }

  forRun(runId: string): readonly PrefixChange[] { return this.runs.get(runId)?.changes ?? []; }
  clear(): void { this.runs.clear(); }
}

/**
 * A prefix break costs a full cache rewrite of everything after it, so it is logged (core.log) instead of living only in memory:
 * the in-memory history is gone after a restart, which made the 2026-11-30 Anthropic rewrite (~50k tokens per call) undiagnosable.
 */
function logBreak(runId: string, change: PrefixChange) {
  if (change.change === "first" || (change.change === "append" && !change.toolsChanged)) return;
  console.warn(JSON.stringify({ event: "viper_prompt_prefix_break", runId, ...change }));
}

function first(modelCallId: string, count: number): PrefixChange {
  return { modelCallId, messages: count, change: "first", firstChangedIndex: null, firstChangedId: null, firstChangedRole: null, prefixShare: null, toolsChanged: false, toolsAdded: [], toolsRemoved: [], toolsReordered: false, toolsModified: [], changedSize: null };
}

function toolDiff(before: Snapshot, after: Snapshot) {
  const had = new Set(before.toolNames), has = new Set(after.toolNames);
  const added = after.toolNames.filter(name => !had.has(name)).slice(0, 8);
  const removed = before.toolNames.filter(name => !has.has(name)).slice(0, 8);
  const modified = after.toolNames.filter(name => had.has(name) && before.toolHashes.get(name) !== after.toolHashes.get(name)).slice(0, 8);
  const reordered = added.length === 0 && removed.length === 0 && before.toolNames.join("\n") !== after.toolNames.join("\n");
  return { added, removed, modified, reordered };
}

function toolChangeFields(previous: Snapshot, next: Snapshot) {
  const toolsChanged = previous.toolsHash !== next.toolsHash;
  const diff = toolsChanged ? toolDiff(previous, next) : { added: [], removed: [], modified: [], reordered: false };
  return { toolsChanged, toolsAdded: diff.added, toolsRemoved: diff.removed, toolsReordered: diff.reordered, toolsModified: diff.modified };
}

function compare(previous: RunState, next: Snapshot, messages: readonly ProbeMessage[], modelCallId: string): PrefixChange {
  const limit = Math.min(previous.hashes.length, next.hashes.length);
  let index = 0;
  while (index < limit && previous.hashes[index] === next.hashes[index]) index++;
  const toolFields = toolChangeFields(previous, next);
  if (index === previous.hashes.length) {
    return { modelCallId, messages: messages.length, change: "append", firstChangedIndex: null, firstChangedId: null, firstChangedRole: null,
      prefixShare: next.hashes.length === index ? 1 : share(next.sizes, index), ...toolFields, changedSize: null };
  }
  const message = messages[index];
  return { modelCallId, messages: messages.length, change: previous.ids[index] === next.ids[index] ? "rewritten" : "replaced", firstChangedIndex: index,
    firstChangedId: message ? String(message.id) : null, firstChangedRole: message ? String(message.role) : null, prefixShare: share(next.sizes, index), ...toolFields,
    changedSize: { before: previous.sizes[index] ?? 0, after: next.sizes[index] ?? 0 } };
}

function share(sizes: readonly number[], index: number): number {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total === 0) return 1;
  return Math.round((sizes.slice(0, index).reduce((sum, size) => sum + size, 0) / total) * 1000) / 1000;
}

export const sharedPrefixProbe = new PrefixProbe();
