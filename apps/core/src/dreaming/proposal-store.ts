import { createHash } from "node:crypto";
import { z } from "zod";
import type { ProPool, ProQuery } from "../runtime/database.js";
import { privateDreamingKey } from "./access.js";
import { dreamCandidateSchema, type DreamCandidate } from "./contracts.js";
import type { DreamingEvidenceStore, EvidenceOwner, EvidenceSnapshot } from "./evidence.js";

export type GrantRef = Pick<EvidenceSnapshot, "conversationId" | "grantId">;
const grantRefs = z.array(z.object({ conversationId: z.string(), grantId: z.uuid() }).strict()).min(1).max(8);
export const proposalBodySchema = z.object({ candidate: dreamCandidateSchema, rationale: z.string().min(1).max(600) }).strict();
export type ProposalBody = z.infer<typeof proposalBodySchema>;
export type PendingProposal = ProposalBody & { readonly grants: readonly GrantRef[] };

export function normalizedText(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
}

function fingerprint(candidate: DreamCandidate) {
  return createHash("sha256").update(JSON.stringify([candidate.kind, normalizedText(candidate.summary)])).digest("hex");
}

export async function insertPendingProposals(tx: ProQuery, owner: EvidenceOwner, proposals: readonly PendingProposal[]) {
  const ids: string[] = [];
  for (const { candidate, rationale, grants } of proposals) {
    const body = proposalBodySchema.parse({ candidate, rationale });
    const { rows } = await tx.query(`INSERT INTO viper_pro.dreaming_proposals (owner_key, fingerprint, id, run_id, body, grants)
      VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (owner_key, fingerprint) DO NOTHING RETURNING id`,
    [privateDreamingKey(owner), fingerprint(candidate), candidate.id, candidate.runId, JSON.stringify(body),
      JSON.stringify(grantRefs.parse(grants))]);
    if (rows.length) ids.push(candidate.id);
  }
  return ids;
}

export async function readDreamingProposals(db: ProPool, evidence: DreamingEvidenceStore, owner: EvidenceOwner, runId: string) {
  const { rows } = await db.query("SELECT body, grants FROM viper_pro.dreaming_proposals WHERE owner_key = $1 AND run_id = $2 ORDER BY id",
    [privateDreamingKey(owner), runId]);
  const results: ProposalBody[] = [];
  for (const row of rows as unknown as { body: string; grants: string }[]) {
    const grants = grantRefs.parse(JSON.parse(row.grants));
    const allowed = await Promise.all(grants.map(grant => evidence.isGranted(owner, grant)));
    if (allowed.every(Boolean)) results.push(proposalBodySchema.parse(JSON.parse(row.body)));
  }
  return results;
}
