import { createHash } from "node:crypto";

/**
 * Diagnostic for prompt-cache misses. The provider cache only matches an exact PREFIX of the request, so the cost of a step is decided by
 * the FIRST message that differs from the previous request of the same run. This records, per model call, which message that was
 * (id, role, rewritten vs replaced), how much of the request sits before it, and whether the tool list changed. Read it through
 * `viper_usage` with a runId, next to the cache-write share of the same call. In memory only; it never affects a request.
 *
 * Two attributions exist for tools, because they cost differently: a change INSIDE the provider's cached prefix (`cacheToolsChanged`)
 * invalidates the whole request, while a tool activated by discovery sits after the cache marker and only costs the tail
 * (`tailToolsAdded`). Anthropic renders `[native tool search, ...tools]` and marks the cache on `stableToolCount - 1`, so the covered
 * region is the first `stableToolCount - 1` tools; the smaller count is used here, which is the conservative reading for any provider.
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
  /** Leading tools the provider keeps in its cached prefix (search + pinned); null when discovery is off. */
  readonly stableToolCount: number | null;
  readonly toolsCount: number;
  /** A change inside the cached tool prefix: the whole request misses, not just the tail. */
  readonly cacheToolsChanged: boolean;
  readonly cacheToolsAdded: readonly string[];
  readonly cacheToolsRemoved: readonly string[];
  /** Tools activated after the marker (discovery): they cost the tail only, so they are not counted as a cache-tools break. */
  readonly tailToolsAdded: readonly string[];
  /** Ids/roles/sizes of the messages up to the first change, so an unexpected system rewrite names its author. Max 6 entries. */
  readonly head: readonly HeadMessage[];
}

export interface HeadMessage { readonly id: string; readonly role: string; readonly size: number }

interface Snapshot {
  hashes: string[]; ids: string[]; sizes: number[]; roles: string[]; toolsHash: string;
  toolNames: string[]; toolHashes: Map<string, string>; stableToolCount: number | null;
}
interface RunState extends Snapshot { changes: PrefixChange[] }
interface ProbeMessage { readonly id: string; readonly role: string }

const MAX_RUNS = 40;
const MAX_CHANGES = 400;
const HEAD_LIMIT = 6;
const digest = (text: string) => createHash("sha1").update(text).digest("base64");

/** Tools covered by the provider's cache marker: one less than the stable count, never the whole list when discovery is off. */
function covered(previous: Snapshot): number {
  if (previous.stableToolCount === null) return previous.toolNames.length;
  return Math.max(0, previous.stableToolCount - 1);
}

export class PrefixProbe {
  private readonly runs = new Map<string, RunState>();

  /** `stableToolCount` is `request.stableToolCount`: undefined means tool discovery did not run for this call. */
  observe(runId: string, modelCallId: string, messages: readonly ProbeMessage[], tools: unknown, stableToolCount?: number): ReadonlyMap<object, number> {
    const serialized = messages.map(message => JSON.stringify(message));
    const hashes = serialized.map(digest);
    const ids = messages.map(message => String(message.id));
    const roles = messages.map(message => String(message.role));
    const sizes = serialized.map(text => text.length);
    const toolsHash = digest(JSON.stringify(tools ?? []));
    const list: readonly unknown[] = Array.isArray(tools) ? tools : [];
    const toolNames = list.map(tool => String((tool as { name?: unknown } | null)?.name ?? ""));
    const toolHashes = new Map(list.map((tool, index) => [toolNames[index]!, digest(JSON.stringify(tool))]));
    const stable = typeof stableToolCount === "number" && Number.isFinite(stableToolCount) && stableToolCount >= 1 ? stableToolCount : null;
    const snapshot: Snapshot = { hashes, ids, sizes, roles, toolsHash, toolNames, toolHashes, stableToolCount: stable };
    const previous = this.runs.get(runId);
    const change = previous ? compare(previous, snapshot, messages, modelCallId) : first(modelCallId, messages.length, stable, toolNames.length);
    const state: RunState = { ...snapshot, changes: [...(previous?.changes ?? []), change].slice(-MAX_CHANGES) };
    logBreak(runId, change);
    this.runs.delete(runId); // re-insert: Map order = recency
    this.runs.set(runId, state);
    while (this.runs.size > MAX_RUNS) this.runs.delete(this.runs.keys().next().value as string);
    // Only share lengths with diagnostics for this call. Never retain message objects in the run snapshot.
    return new Map(messages.map((message, index) => [message, sizes[index]!]));
  }

  forRun(runId: string): readonly PrefixChange[] { return this.runs.get(runId)?.changes ?? []; }
  clear(): void { this.runs.clear(); }
}

/**
 * A prefix break costs a full cache rewrite of everything after it, so it is logged (core.log) instead of living only in memory:
 * the in-memory history is gone after a restart, which made the 2026-11-30 Anthropic rewrite (~50k tokens per call) undiagnosable.
 */
function logBreak(runId: string, change: PrefixChange) {
  if (change.change === "first") return;
  if (change.change === "append" && !change.toolsChanged) return;
  console.warn(JSON.stringify({ event: "viper_prompt_prefix_break", runId, ...change }));
}

function first(modelCallId: string, count: number, stable: number | null, toolsCount: number): PrefixChange {
  return { modelCallId, messages: count, change: "first", firstChangedIndex: null, firstChangedId: null, firstChangedRole: null, prefixShare: null,
    toolsChanged: false, toolsAdded: [], toolsRemoved: [], toolsReordered: false, toolsModified: [], changedSize: null,
    stableToolCount: stable, toolsCount, cacheToolsChanged: false, cacheToolsAdded: [], cacheToolsRemoved: [], tailToolsAdded: [], head: [] };
}

function toolDiff(before: Snapshot, after: Snapshot) {
  const had = new Set(before.toolNames), has = new Set(after.toolNames);
  const added = after.toolNames.filter(name => !had.has(name)).slice(0, 8);
  const removed = before.toolNames.filter(name => !has.has(name)).slice(0, 8);
  const modified = after.toolNames.filter(name => had.has(name) && before.toolHashes.get(name) !== after.toolHashes.get(name)).slice(0, 8);
  const reordered = added.length === 0 && removed.length === 0 && before.toolNames.join("\n") !== after.toolNames.join("\n");
  return { added, removed, modified, reordered };
}

/**
 * Did the tool text INSIDE the cache marker change? `request.tools` holds the pinned tools first (the adapter prepends its own native
 * tool-search entry), so with discovery on the covered part is the first `stableToolCount - 1` tools. Positions matter: a tool inserted
 * before the marker shifts the cached text, while one appended after it does not.
 */
function cacheToolDiff(before: Snapshot, after: Snapshot) {
  if (before.stableToolCount === null || after.stableToolCount === null)
    return { changed: before.toolsHash !== after.toolsHash, added: after.toolNames.filter(name => !before.toolNames.includes(name)).slice(0, 8),
      removed: before.toolNames.filter(name => !after.toolNames.includes(name)).slice(0, 8) };
  const size = Math.min(covered(before), covered(after));
  const names = before.toolNames.slice(0, size), next = after.toolNames.slice(0, size);
  for (let index = 0; index < size; index++) {
    if (names[index] !== next[index]) return { changed: true, added: next.filter(name => !names.includes(name)).slice(0, 8),
      removed: names.filter(name => !next.includes(name)).slice(0, 8) };
  }
  const modified = next.filter(name => before.toolHashes.get(name) !== after.toolHashes.get(name)).slice(0, 8);
  return { changed: modified.length > 0, added: modified, removed: [] };
}

function toolChangeFields(previous: Snapshot, next: Snapshot) {
  const toolsChanged = previous.toolsHash !== next.toolsHash;
  const diff = toolsChanged ? toolDiff(previous, next) : { added: [], removed: [], modified: [], reordered: false };
  const cache = toolsChanged ? cacheToolDiff(previous, next) : { changed: false, added: [], removed: [] };
  // A tool counts as a tail cost when it is new AND lands after the covered region (discovery appends there). Without discovery the
  // whole list sits inside the prefix, so any change is already reported as a cache-tools break and nothing is a tail cost.
  const discoveryOff = previous.stableToolCount === null || next.stableToolCount === null;
  const coveredCount = discoveryOff ? Number.POSITIVE_INFINITY : Math.min(covered(previous), covered(next));
  const tail = toolsChanged && !discoveryOff ? next.toolNames.map((name, index) => ({ name, index }))
    .filter(({ name, index }) => index >= coveredCount && !previous.toolNames.includes(name)).map(({ name }) => name).slice(0, 8) : [];
  return { toolsChanged, toolsAdded: diff.added, toolsRemoved: diff.removed, toolsReordered: diff.reordered, toolsModified: diff.modified,
    stableToolCount: next.stableToolCount ?? previous.stableToolCount, toolsCount: next.toolNames.length,
    cacheToolsChanged: cache.changed, cacheToolsAdded: cache.added, cacheToolsRemoved: cache.removed, tailToolsAdded: tail };
}

/** The messages up to and including the first change: names an unexpected system rewrite (a different id at the same index). */
function head(previous: Snapshot, next: Snapshot, upto: number): readonly HeadMessage[] {
  const limit = Math.min(upto + 1, Math.max(previous.ids.length, next.ids.length), HEAD_LIMIT);
  const seen: HeadMessage[] = [];
  for (let index = 0; index < limit; index++) {
    const after = next.ids.length > index;
    seen.push({ id: String(after ? next.ids[index] : previous.ids[index]), role: String(after ? next.roles[index] : previous.roles[index]),
      size: Number(after ? next.sizes[index] : previous.sizes[index]) });
  }
  return seen;
}

function compare(previous: RunState, next: Snapshot, messages: readonly ProbeMessage[], modelCallId: string): PrefixChange {
  const limit = Math.min(previous.hashes.length, next.hashes.length);
  let index = 0;
  while (index < limit && previous.hashes[index] === next.hashes[index]) index++;
  const toolFields = toolChangeFields(previous, next);
  if (index === previous.hashes.length) {
    return { modelCallId, messages: messages.length, change: "append", firstChangedIndex: null, firstChangedId: null, firstChangedRole: null,
      prefixShare: next.hashes.length === index ? 1 : share(next.sizes, index), ...toolFields, changedSize: null, head: head(previous, next, 0) };
  }
  const message = messages[index];
  return { modelCallId, messages: messages.length, change: previous.ids[index] === next.ids[index] ? "rewritten" : "replaced", firstChangedIndex: index,
    firstChangedId: message ? String(message.id) : null, firstChangedRole: message ? String(message.role) : null, prefixShare: share(next.sizes, index), ...toolFields,
    changedSize: { before: previous.sizes[index] ?? 0, after: next.sizes[index] ?? 0 }, head: head(previous, next, index) };
}

function share(sizes: readonly number[], index: number): number {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total === 0) return 1;
  return Math.round((sizes.slice(0, index).reduce((sum, size) => sum + size, 0) / total) * 1000) / 1000;
}

export const sharedPrefixProbe = new PrefixProbe();
