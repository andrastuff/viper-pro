import { randomUUID } from "node:crypto";
import { z } from "zod";
import { DREAMING_LIMITS, dreamCandidateSchema } from "./contracts.js";
import { redactDreamingText, type DreamingEvidenceStore, type EvidenceSnapshot } from "./evidence.js";
import type { PendingProposal } from "./proposal-store.js";

type EvidencePage = NonNullable<Awaited<ReturnType<DreamingEvidenceStore["read"]>>>;
export type SourcePage = EvidencePage & { readonly source: EvidenceSnapshot };
type EvidenceItem = EvidencePage["items"][number];
type ModelEvidence = EvidenceItem | (Omit<EvidenceItem, "text"> & { readonly sameTextAs: string });
const draftSchema = z.object({
  kind: z.enum(["fact", "decision", "lesson", "pitfall", "preference"]),
  summary: z.string().trim().min(1).max(2_000),
  rationale: z.string().trim().min(1).max(600),
  citations: z.array(z.object({ id: z.string().min(1).max(128), excerpt: z.string().trim().min(8).max(400) }).strict())
    .min(1).max(8),
}).strict();
const responseSchema = z.array(draftSchema).max(DREAMING_LIMITS.candidates);
export const dreamingResponseEnvelope = z.object({ drafts: responseSchema }).strict();

export function packEvidence(items: readonly EvidenceItem[]): readonly ModelEvidence[] {
  const seen = new Map<string, string>();
  return items.map(({ text, ...ref }) => {
    const first = seen.get(text);
    if (first !== undefined) return { ...ref, sameTextAs: first };
    seen.set(text, ref.id);
    return { ...ref, text };
  });
}

function provenDraft(runId: string, draft: z.infer<typeof draftSchema>, index: ReadonlyMap<string, IndexedItem>): PendingProposal | null {
  const evidence = [];
  const sources = new Map<string, PendingProposal["grants"][number]>();
  const used = new Set<string>();
  for (const { id, excerpt } of draft.citations) {
    const item = index.get(id);
    if (!item || used.has(id) || !item.text.includes(excerpt)) return null;
    used.add(id);
    evidence.push({ id, kind: "message", observedAt: item.observedAt });
    sources.set(item.conversationId, { conversationId: item.conversationId, grantId: item.grantId });
  }
  if (draft.kind === "preference" && sources.size < 2) return null;
  const parsed = dreamCandidateSchema.safeParse({ id: randomUUID(), runId, kind: draft.kind, action: "propose",
    summary: redactDreamingText(draft.summary), evidence, revision: 0, state: "pending" });
  if (!parsed.success) return null;
  return { candidate: parsed.data, rationale: redactDreamingText(draft.rationale), grants: [...sources.values()] };
}

type IndexedItem = EvidenceItem & { readonly grantId: string };

export function validateDrafts(runId: string, pages: readonly SourcePage[], response: unknown) {
  const parsed = responseSchema.safeParse(response);
  if (!parsed.success) return null;
  const index = new Map<string, IndexedItem>();
  for (const { source, items } of pages) {
    for (const item of items) {
      if (index.has(item.id)) return null;
      index.set(item.id, { ...item, grantId: source.grantId });
    }
  }
  const proposals: PendingProposal[] = [];
  for (const draft of parsed.data) {
    const proposal = provenDraft(runId, draft, index);
    if (!proposal) return null;
    proposals.push(proposal);
  }
  return proposals;
}
