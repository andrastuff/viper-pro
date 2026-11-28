import { dreamingOwnerKey } from "./access.js";
import { dreamDigestSchema, type DreamDigest } from "./contracts.js";
import type { DreamingSettings } from "./contracts.js";
import { evaluateDreamingGate } from "./gate.js";
import { DreamingExtractionError, type ExtractionFailure } from "./personal-runner.js";
import type { DreamingStore, DreamLease, DreamCheckpoint, DreamingPublication } from "./store.js";

type GateFacts = Omit<Parameters<typeof evaluateDreamingGate>[0], "now" | "allocatedSlots">;
type DreamingResult = DreamDigest | { readonly digest: DreamDigest; readonly publish: DreamingPublication }
  | { readonly failure: ExtractionFailure } | { readonly yielded: true };
export interface DreamingTickDeps {
  readonly store: DreamingStore;
  readonly now: () => number;
  /** Resolve current settings, authorization, consent and foreground work from server state. */
  readonly readFacts: () => Promise<GateFacts | null>;
  readonly run: (work: { readonly id: string; readonly signal: AbortSignal; readonly checkpoint: DreamCheckpoint | null;
    readonly settings: DreamingSettings;
    readonly save: (value: DreamCheckpoint) => Promise<boolean> }) => Promise<DreamingResult>;
  readonly signal?: AbortSignal;
}

function prepare(deps: DreamingTickDeps, facts: GateFacts) {
  const gate = evaluateDreamingGate({ ...facts, now: deps.now(), allocatedSlots: () => 0 });
  // The atomic store, not an optimistic count, enforces the single slot and permits lease recovery.
  return gate.allowed ? { window: gate.window, owner: dreamingOwnerKey(facts.settings.mode, facts.access),
    revision: facts.settings.revision, settings: facts.settings } : null;
}

type Scheduled = NonNullable<ReturnType<typeof prepare>>;

async function stillEligible(deps: DreamingTickDeps, slot: Scheduled) {
  const current = await deps.readFacts();
  if (!current) return false;
  const next = prepare(deps, current);
  return next?.owner === slot.owner && next.revision === slot.revision && next.window.key === slot.window.key;
}

async function publish(deps: DreamingTickDeps, lease: DreamLease, result: DreamingResult) {
  if ("yielded" in result) return "yielded" as const;
  if ("failure" in result) return await deps.store.fail(lease, result.failure) ? "failed" as const : "yielded" as const;
  const publication = "publish" in result ? result.publish : undefined;
  const parsed = dreamDigestSchema.safeParse("digest" in result ? result.digest : result);
  if (!parsed.success || parsed.data.runId !== lease.id) {
    return await deps.store.fail(lease, "invalid_output") ? "failed" as const : "yielded" as const;
  }
  return await deps.store.complete(lease, parsed.data, publication) ? "completed" as const : "yielded" as const;
}

async function execute(deps: DreamingTickDeps, lease: DreamLease, slot: Scheduled) {
  const controller = new AbortController();
  const timeout = AbortSignal.timeout(Math.max(0, lease.deadlineAt - deps.now()));
  const signal = AbortSignal.any([controller.signal, timeout, ...(deps.signal ? [deps.signal] : [])]);
  let heartbeat: Promise<boolean> | undefined;
  const refresh = () => heartbeat ??= (async () => {
    if (signal.aborted) return false;
    const live = await stillEligible(deps, slot) && await deps.store.heartbeat(lease);
    if (!live) controller.abort();
    return live;
  })().catch(() => { controller.abort(); return false; }).finally(() => { heartbeat = undefined; });
  const timer = setInterval(() => void refresh(), 5_000);
  timer.unref();
  try {
    if (!await refresh()) return "yielded";
    const result = await deps.run({ id: lease.id, signal, checkpoint: lease.checkpoint, settings: slot.settings,
      save: async value => await refresh() && await deps.store.checkpoint(lease, value) });
    if (!await refresh()) return "yielded";
    return await publish(deps, lease, result);
  } catch (error) {
    const reason = error instanceof DreamingExtractionError ? error.reason : "internal_error";
    return signal.aborted || !await refresh() || !await deps.store.fail(lease, reason) ? "yielded" : "failed";
  } finally {
    clearInterval(timer);
    await heartbeat;
    // This only releases an active lease that still belongs to this worker. Terminal rows are untouched.
    await deps.store.yield(lease);
  }
}

/** Runs one authorized window slot. The lifecycle owner supplies candidates and an abort signal. */
export async function tickDreaming(deps: DreamingTickDeps): Promise<"skipped" | "yielded" | "failed" | "completed"> {
  if (deps.signal?.aborted) return "skipped";
  const facts = await deps.readFacts();
  if (!facts) return "skipped";
  await deps.store.expire(dreamingOwnerKey(facts.settings.mode, facts.access));
  const slot = prepare(deps, facts);
  if (!slot) return "skipped";
  const lease = await deps.store.claim(slot.owner, slot.revision, slot.window);
  return lease ? execute(deps, lease, slot) : "skipped";
}
