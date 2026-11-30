import { createHash } from "node:crypto";
import { createUserMemory } from "viper-engine";
import { z } from "zod";
import { isSqlite, proTransaction, type ProPool, type ProQuery } from "../runtime/database.js";
import { invalidateProjectMemory, saveProjectMemoryInTransaction } from "../memory/store.js";
import { invalidateBehaviorCache } from "../learning/behavior-source.js";
import { extractText } from "../conversations/text.js";
import { privateDreamingKey } from "./access.js";
import { dreamCandidateSchema, type DreamCandidate } from "./contracts.js";
import { redactDreamingText, type DreamingEvidenceStore, type EvidenceOwner, type EvidenceSnapshot } from "./evidence.js";

export type GrantRef = Pick<EvidenceSnapshot, "conversationId" | "grantId">;
const grantRefs = z.array(z.object({ conversationId: z.string(), grantId: z.uuid() }).strict()).min(1).max(8);
export const proposalBodySchema = z.object({
  candidate: dreamCandidateSchema, rationale: z.string().min(1).max(600),
  review: z.object({ decision: z.enum(["rejected", "accepted", "acknowledged"]), reason: z.string().trim().max(600),
    actorId: z.string().min(1), at: z.iso.datetime({ precision: 3 }),
    memoryId: z.string().min(1).max(128).optional() }).strict().optional(),
}).strict();
export type ProposalBody = z.infer<typeof proposalBodySchema>;
export type PendingProposal = ProposalBody & { readonly grants: readonly GrantRef[] };

export function normalizedText(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
}

function fingerprint(candidate: DreamCandidate) {
  return createHash("sha256").update(JSON.stringify([candidate.kind, normalizedText(candidate.summary)])).digest("hex");
}

async function existingMemories(tx: ProQuery, owner: EvidenceOwner) {
  const { actorId, appId, tenantId } = owner.scope;
  const [projects, users] = await Promise.all([
    tx.query("SELECT id, body FROM viper_pro.project_memory WHERE workspace_id = $1 AND (expires_at IS NULL OR expires_at > $2) LIMIT 1000",
      [owner.workspaceId, new Date().toISOString()]),
    tx.query(`SELECT n.id, m.content FROM viper_engine.memory_notes n
      JOIN viper_engine.messages m ON m.id = n.source_message_id AND m.actor_id = n.actor_id AND m.app_id = n.app_id AND m.tenant_key = n.tenant_key
      WHERE n.actor_id = $1 AND n.app_id = $2 AND n.tenant_key = $3 AND n.status = 'active' LIMIT 1000`,
    [actorId, appId, tenantId ?? ""]),
  ]);
  const entries = new Map<string, { kind: "project" | "user"; id: string }>();
  for (const row of projects.rows as unknown as { id: string; body: string }[]) {
    entries.set(normalizedText(row.body), { kind: "project", id: row.id });
  }
  for (const row of users.rows as unknown as { id: string; content: unknown }[]) {
    entries.set(normalizedText(extractText(row.content)), { kind: "user", id: row.id });
  }
  return entries;
}

async function candidateFingerprint(tx: ProQuery, owner: EvidenceOwner, candidate: DreamCandidate) {
  const base = fingerprint(candidate);
  const { rows } = await tx.query(`SELECT body FROM viper_pro.dreaming_proposals
    WHERE owner_key = $1 AND (fingerprint = $2 OR fingerprint LIKE $3)`, [privateDreamingKey(owner), base, `${base}:%`]);
  if (!rows.length) return base;
  const previous = (rows as unknown as { body: string }[]).map(row => proposalBodySchema.parse(JSON.parse(row.body)))
    .filter(row => row.candidate.action === candidate.action);
  if (previous.some(row => row.candidate.state !== "rejected")) return null;
  const seen = new Set(previous.flatMap(row => row.candidate.evidence.map(item => item.id)));
  if (previous.length && !candidate.evidence.some(item => !seen.has(item.id))) return null;
  const ids = candidate.evidence.map(item => item.id).sort();
  const suffix = createHash("sha256").update(JSON.stringify([candidate.action, ids])).digest("hex");
  return `${base}:${suffix}`;
}

export async function insertPendingProposals(tx: ProQuery, owner: EvidenceOwner, proposals: readonly PendingProposal[]) {
  const ids: string[] = [];
  const memories = proposals.length ? await existingMemories(tx, owner) : new Map();
  for (const { candidate: draft, rationale, grants } of proposals) {
    const relatedMemory = draft.action === "propose" ? memories.get(normalizedText(draft.summary)) : undefined;
    const candidate = relatedMemory ? { ...draft, action: "flag_duplicate" as const, relatedMemory } : draft;
    const key = await candidateFingerprint(tx, owner, candidate);
    if (!key) continue;
    const body = proposalBodySchema.parse({ candidate, rationale });
    const { rows } = await tx.query(`INSERT INTO viper_pro.dreaming_proposals (owner_key, fingerprint, id, run_id, body, grants)
      VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (owner_key, fingerprint) DO NOTHING RETURNING id`,
    [privateDreamingKey(owner), key, candidate.id, candidate.runId, JSON.stringify(body),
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

export async function readProposalEvidence(db: ProPool, evidence: DreamingEvidenceStore, owner: EvidenceOwner,
  runId: string, proposalId: string) {
  const { rows } = await db.query("SELECT body, grants FROM viper_pro.dreaming_proposals WHERE owner_key = $1 AND run_id = $2 AND id = $3",
    [privateDreamingKey(owner), runId, proposalId]);
  const row = rows[0] as { body: string; grants: string } | undefined;
  if (!row) return null;
  const body = proposalBodySchema.parse(JSON.parse(row.body));
  const grants = grantRefs.parse(JSON.parse(row.grants));
  const all = await Promise.all(body.candidate.evidence.map(async item => {
    if (item.kind !== "message") return null;
    const found = await Promise.all(grants.map(grant => evidence.message(owner, grant, item.id)));
    return found.find(Boolean) ?? null;
  }));
  return all.every(Boolean) ? all : null;
}

/** Revision and the original body form a compare-and-set for concurrent reviewers. */
export async function rejectDreamingProposal(db: ProPool, evidence: DreamingEvidenceStore, owner: EvidenceOwner,
  runId: string, proposalId: string, revision: number, reason: string, now: () => number = Date.now,
  decision: "rejected" | "acknowledged" = "rejected") {
  const available = await readDreamingProposals(db, evidence, owner, runId);
  const body = available.find(item => item.candidate.id === proposalId);
  if (!body || body.candidate.state !== "pending" || body.candidate.revision !== revision) return null;
  if (decision === "acknowledged" && body.candidate.action === "propose") return null;
  const rejected = proposalBodySchema.parse({
    ...body, candidate: { ...body.candidate, state: decision === "rejected" ? "rejected" : "accepted", revision: revision + 1 },
    review: { decision, reason: redactDreamingText(reason), actorId: owner.scope.actorId, at: new Date(now()).toISOString() },
  });
  const { rows } = await db.query(`UPDATE viper_pro.dreaming_proposals SET body = $5
    WHERE owner_key = $1 AND run_id = $2 AND id = $3 AND body = $4 RETURNING id`,
  [privateDreamingKey(owner), runId, proposalId, JSON.stringify(body), JSON.stringify(rejected)]);
  return rows.length ? rejected : null;
}

class ReviewConflict extends Error {}
const acceptedKinds = z.enum(["fact", "decision", "lesson", "pitfall"]);

async function lockProposalEvidence(tx: ProQuery, evidence: DreamingEvidenceStore, owner: EvidenceOwner,
  body: ProposalBody, rawGrants: string) {
  const grants = grantRefs.parse(JSON.parse(rawGrants)).sort((a, b) => a.conversationId.localeCompare(b.conversationId));
  for (const grant of grants) if (!await evidence.lockGranted(tx, owner, grant)) throw new ReviewConflict();
  for (const item of body.candidate.evidence) {
    if (item.kind !== "message" || !await evidence.lockMessage(tx, owner, item.id)) throw new ReviewConflict();
  }
}

async function savePreference(db: ProPool, tx: ProQuery, owner: EvidenceOwner, body: ProposalBody) {
  // Engine memory uses transaction-bound stores so its idempotency and source creation share this review transaction.
  const bound = {
    ...(isSqlite(db) ? { dialect: "sqlite" as const } : {}),
    query: tx.query.bind(tx),
    transaction: async <T>(work: (query: ProQuery) => Promise<T>) => work(tx),
    connect: async () => { throw new Error("Cannot acquire a connection inside a review transaction"); },
  } as unknown as Parameters<typeof createUserMemory>[0];
  const note = await createUserMemory(bound).save(owner.scope, {
    requestId: body.candidate.id, text: body.candidate.summary,
  });
  return note.noteId;
}

function validateAcceptedKind(body: ProposalBody, project?: string, title?: string) {
  const kind = acceptedKinds.safeParse(body.candidate.kind);
  if ((!kind.success && body.candidate.kind !== "preference") || body.candidate.action !== "propose") throw new ReviewConflict();
  if (kind.success && (!project || !title)) throw new ReviewConflict();
  return kind;
}

export async function acceptDreamingProposal(db: ProPool, evidence: DreamingEvidenceStore, owner: EvidenceOwner,
  runId: string, proposalId: string, revision: number, project?: string, title?: string, now: () => number = Date.now) {
  try {
    const accepted = await proTransaction(db, async tx => {
      // This first write acquires the SQLite writer lock and reserves the proposal in PostgreSQL.
      const locked = await tx.query(`UPDATE viper_pro.dreaming_proposals SET body = body
        WHERE owner_key = $1 AND run_id = $2 AND id = $3 RETURNING body, grants`,
      [privateDreamingKey(owner), runId, proposalId]);
      const row = locked.rows[0] as { body: string; grants: string } | undefined;
      if (!row) throw new ReviewConflict();
      const body = proposalBodySchema.parse(JSON.parse(row.body));
      if (body.candidate.state !== "pending" || body.candidate.revision !== revision) throw new ReviewConflict();
      const kind = validateAcceptedKind(body, project, title);
      await lockProposalEvidence(tx, evidence, owner, body, row.grants);
      const memoryId = kind.success ? (await saveProjectMemoryInTransaction(db, tx, owner.workspaceId, owner.scope, {
        project: project!, kind: kind.data, title: title!, body: body.candidate.summary, expectedRevision: 0,
      })).id : await savePreference(db, tx, owner, body);
      const result = proposalBodySchema.parse({ ...body, candidate: { ...body.candidate, state: "accepted", revision: revision + 1 },
        review: { decision: "accepted", reason: "", actorId: owner.scope.actorId, at: new Date(now()).toISOString(), memoryId } });
      await tx.query("UPDATE viper_pro.dreaming_proposals SET body = $4 WHERE owner_key = $1 AND run_id = $2 AND id = $3",
        [privateDreamingKey(owner), runId, proposalId, JSON.stringify(result)]);
      return result;
    });
    invalidateProjectMemory(db, owner.workspaceId);
    invalidateBehaviorCache(owner.scope);
    return accepted;
  } catch (error) {
    if (error instanceof ReviewConflict || error instanceof Error && error.message === "Project memory revision conflict") return null;
    throw error;
  }
}
