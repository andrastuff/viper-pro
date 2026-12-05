import { DREAMING_LIMITS, type DreamDigest } from "./contracts.js";
import type { DreamingEvidenceStore, EvidenceOwner } from "./evidence.js";
import { packEvidence, validateDrafts, type SourcePage } from "./personal-drafts.js";
import { insertPendingProposals, type PendingProposal } from "./proposal-store.js";
import type { PersonalDreamRunner } from "./runtime.js";
import type { TrustedScope } from "viper-engine";
import { DreamingSourceChanged, type DreamingPublication } from "./store.js";

export interface DreamingExtractor {
  /** Only the pinned model may be used. The adapter must enforce the total token allowance. */
  (request: { readonly scope: TrustedScope; readonly provider: string; readonly model: string; readonly maxTokens: number; readonly signal: AbortSignal;
    readonly evidence: ReturnType<typeof packEvidence> }): Promise<{ readonly drafts: unknown; readonly tokens: number | null }>;
  readonly maxEvidenceBytes?: (maxTokens: number, provider?: string) => number;
}

export type ExtractionFailure = "invalid_output" | "budget_exhausted" | "provider_unavailable";
export class DreamingExtractionError extends Error {
  constructor(readonly reason: ExtractionFailure) { super(reason); }
}

type Work = Parameters<PersonalDreamRunner>[2];
type PinnedModel = { readonly provider: string; readonly model: string };
type Extraction = { readonly proposals: readonly PendingProposal[]; readonly tokens: number | null }
  | { readonly yielded: true } | { readonly failure: ExtractionFailure };

async function gather(evidence: DreamingEvidenceStore, owner: EvidenceOwner, signal: AbortSignal, inputBytes: number) {
  const pages: SourcePage[] = [];
  let items: SourcePage["items"] = [];
  let packed: ReturnType<typeof packEvidence> = [];
  for (const source of await evidence.snapshots(owner, null, 8, true)) {
    signal.throwIfAborted();
    const page = await evidence.read(owner, source, inputBytes);
    if (!page) continue;
    const combined = [...items, ...page.items];
    if (combined.length > DREAMING_LIMITS.sourceItems) break;
    const next = packEvidence(combined);
    if (Buffer.byteLength(JSON.stringify(next)) > inputBytes) break;
    items = combined;
    packed = next;
    pages.push({ ...page, source });
  }
  return { pages, packed };
}

function commitPages(evidence: DreamingEvidenceStore, owner: EvidenceOwner, pages: readonly SourcePage[],
  proposals: readonly PendingProposal[]): DreamingPublication {
  return async tx => {
    for (const { source, nextPosition } of pages) {
      if (!await evidence.advance(owner, source, nextPosition, tx)) throw new DreamingSourceChanged();
    }
    return insertPendingProposals(tx, owner, proposals);
  };
}

function validUsage(tokens: number | null, maxTokens: number) {
  return tokens === null || (Number.isSafeInteger(tokens) && tokens >= 0 && tokens <= maxTokens);
}

async function extractDrafts(work: Work, evidence: DreamingEvidenceStore, owner: EvidenceOwner, extract: DreamingExtractor,
  model: PinnedModel, { pages, packed }: Awaited<ReturnType<typeof gather>>, now: () => number): Promise<Extraction> {
  // Reserve the slot allowance before inference. A crash cannot replay a call whose cost is unknown.
  if (work.checkpoint) return { failure: "budget_exhausted" };
  const { signal, settings: { maxTokensPerRun: maxTokens } } = work;
  if (!await work.save({ scanCursor: null, modelCalls: 1, reservedTokens: maxTokens })) return { yielded: true };
  const granted = await Promise.all(pages.map(({ source }) => evidence.isGranted(owner, source, source.afterPosition)));
  if (!granted.every(Boolean)) return { yielded: true };
  signal.throwIfAborted();
  const result = await extract({ scope: owner.scope, ...model, evidence: packed, maxTokens, signal });
  signal.throwIfAborted();
  if (!validUsage(result.tokens, maxTokens)) return { failure: "budget_exhausted" };
  const proposals = validateDrafts(work.id, pages, result.drafts, now());
  return proposals ? { proposals, tokens: result.tokens } : { failure: "invalid_output" };
}

function formatDigest(runId: string, now: number, summary: string, modelCalls: number, tokens: number | null): DreamDigest {
  return { runId, summary, candidateIds: [], finishedAt: new Date(now).toISOString(), modelCalls, tokens };
}

function priorUsage(work: Work) {
  return work.checkpoint ? { calls: work.checkpoint.modelCalls, tokens: null } : { calls: 0, tokens: 0 };
}

export function createPersonalDreamRunner(evidence: DreamingEvidenceStore, extract: DreamingExtractor,
  now: () => number = Date.now): PersonalDreamRunner {
  return async (scope, workspaceId, work) => {
    const { settings, signal } = work;
    if (settings.mode !== "personal" || !settings.model) return { failure: "invalid_output" };
    const owner = { scope, workspaceId };
    const inputBytes = extract.maxEvidenceBytes?.(settings.maxTokensPerRun, settings.model.provider) ?? DREAMING_LIMITS.inputBytes;
    if (inputBytes < 512) return { failure: "budget_exhausted" };
    const batch = await gather(evidence, owner, signal, inputBytes);
    if (!batch.packed.length) {
      const { calls, tokens } = priorUsage(work);
      const digest = formatDigest(work.id, now(), "Tidak ada bukti baru untuk dinilai.", calls, tokens);
      return { digest, publish: commitPages(evidence, owner, batch.pages, []) };
    }
    const result = await extractDrafts(work, evidence, owner, extract, settings.model, batch, now);
    if (!("proposals" in result)) return result;
    return { digest: formatDigest(work.id, now(), "Bukti baru telah diperiksa untuk usulan memori.", 1, result.tokens),
      publish: commitPages(evidence, owner, batch.pages, result.proposals) };
  };
}
