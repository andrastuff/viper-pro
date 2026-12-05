import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { TrustedScope } from "viper-engine";
import { isSqlite, proTransaction, type ProPool, type ProQuery } from "../runtime/database.js";
import { projectId } from "../python/paths.js";
import { MEMORY_KINDS } from "./schema.js";
import { buildDocs, normalize, rankIndexed, type IndexedDoc, type MemoryCandidate } from "./search.js";
import {
  detectMemoryPoisoning,
  extractProvenanceFromTags,
  memoryProvenanceSchema,
  mergeProvenanceTags,
} from "./guard.js";

export const MAX_MEMORIES_PER_WORKSPACE = 1000;
const CANDIDATES = 1000;
const INDEX_TTL_MS = 60_000;
const MAX_CACHED_WORKSPACES = 32;
const poolIndexCache = new WeakMap<ProPool, Map<string, { readonly sig: string; readonly docs: readonly IndexedDoc[]; readonly at: number }>>();
const SECRET = /(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*\S{8,}|-----BEGIN [A-Z ]*PRIVATE KEY|\b(sk|ghp|xox[bp]|vps)_[A-Za-z0-9]{16,}/i;

export const memoryInput = z.object({
  project: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/),
  kind: z.enum(MEMORY_KINDS),
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(1).max(2000),
  tags: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  provenance: memoryProvenanceSchema.optional(),
  expiresAt: z.iso.datetime().nullable().optional(),
  expectedRevision: z.number().int().min(0).optional(),
}).strict();
export type MemoryInput = z.input<typeof memoryInput>;

function titleKey(title: string) { return normalize(title).replace(/\s+/g, " ").trim(); }
function iso(value: unknown) { return value instanceof Date ? value.toISOString() : String(value); }
function tagList(value: unknown): string[] {
  const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
  return Array.isArray(parsed) ? parsed.map(String) : [];
}
function toCandidate(row: Record<string, unknown>): MemoryCandidate {
  return { id: String(row.id), project: String(row.project_id), kind: String(row.kind), title: String(row.title),
    body: String(row.body), tags: tagList(row.tags), updatedAt: iso(row.updated_at), revision: Number(row.revision),
    expiresAt: row.expires_at == null ? null : iso(row.expires_at), updatedBy: String(row.updated_by) };
}
function toRecord(row: Record<string, unknown>) {
  const candidate = toCandidate(row);
  const { tags, provenance } = extractProvenanceFromTags(candidate.tags);
  return { ...candidate, tags: [...tags], ...(provenance ? { provenance } : {}),
    createdBy: String(row.created_by), updatedBy: String(row.updated_by),
    createdAt: iso(row.created_at), revision: Number(row.revision), expiresAt: row.expires_at == null ? null : iso(row.expires_at) };
}
function checkedExpiry(value: string | null | undefined, now: string) {
  if (!value) return value;
  const expiry = new Date(value).toISOString();
  if (expiry <= now) throw new Error("Project memory expiry must be in the future");
  return expiry;
}

async function updateOrInsert(
  tx: Parameters<Parameters<typeof proTransaction>[1]>[0],
  workspaceId: string,
  existing: Record<string, unknown> | undefined,
  id: string,
  fields: readonly unknown[],
  expiry: string | null | undefined,
  project: string,
  key: string,
) {
  if (existing) {
    const expiresAt = expiry === undefined ? existing.expires_at : expiry;
    const updated = await tx.query(`UPDATE viper_pro.project_memory SET kind=$3,title=$4,body=$5,tags=$6,updated_by=$7,updated_at=$8,
      expires_at=$9,revision=revision+1 WHERE workspace_id=$1 AND id=$2 AND revision=$10`,
    [workspaceId, id, ...fields, expiresAt, existing.revision]);
    if (!updated.rowCount) throw new Error("Project memory revision conflict");
    return;
  }
  const count = await tx.query("SELECT count(*) AS n FROM viper_pro.project_memory WHERE workspace_id=$1", [workspaceId]);
  if (Number((count.rows[0] as Record<string, unknown>).n) >= MAX_MEMORIES_PER_WORKSPACE) throw new Error("Project memory is full; forget outdated notes first");
  await tx.query(`INSERT INTO viper_pro.project_memory(id,workspace_id,project_id,title_key,kind,title,body,tags,created_by,updated_by,created_at,updated_at,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$10,$11)`, [id, workspaceId, project, key, ...fields, expiry ?? null]);
}

function invalidateIndex(pool: ProPool, workspaceId: string) {
  poolIndexCache.get(pool)?.delete(workspaceId);
}

/** Shared transactional write path for reviewed proposals and normal project-memory saves. */
export async function saveProjectMemoryInTransaction(pool: ProPool, tx: ProQuery, workspaceId: string,
  scope: TrustedScope, input: MemoryInput) {
  const value = memoryInput.parse(input); projectId(value.project);
  const combined = [value.title, value.body, ...value.tags].join("\n");
  if (SECRET.test(combined)) throw new Error("Project memory must not contain secrets or credentials");
  const poisoning = detectMemoryPoisoning(combined);
  if (!poisoning.safe) throw new Error(`Project memory rejected by anti-poisoning guard: ${poisoning.reason}`);
  const tags = mergeProvenanceTags(value.tags, value.provenance), now = new Date().toISOString(), key = titleKey(value.title);
  const expiry = checkedExpiry(value.expiresAt, now);
  if (!isSqlite(pool)) await tx.query("SELECT id FROM viper_pro.workspaces WHERE id=$1 FOR UPDATE", [workspaceId]);
  const matches = await tx.query("SELECT id,revision,expires_at FROM viper_pro.project_memory WHERE workspace_id=$1 AND project_id=$2 AND title_key=$3",
    [workspaceId, value.project, key]);
  const existing = matches.rows[0] as Record<string, unknown> | undefined;
  const revision = Number(existing?.revision ?? 0), id = existing ? String(existing.id) : randomUUID();
  if (revision !== (value.expectedRevision ?? 0)) throw new Error("Project memory revision conflict");
  const fields = [value.kind, value.title, value.body, JSON.stringify(tags), scope.actorId, now];
  await updateOrInsert(tx, workspaceId, existing, id, fields, expiry, value.project, key);
  return { id, revision: revision + 1, updated: Boolean(existing), project: value.project, kind: value.kind, title: value.title };
}

export function invalidateProjectMemory(pool: ProPool, workspaceId: string) {
  invalidateIndex(pool, workspaceId);
}

function cacheWorkspaceIndex(pool: ProPool, workspaceId: string, sig: string, docs: readonly IndexedDoc[]) {
  let map = poolIndexCache.get(pool);
  if (!map) { map = new Map(); poolIndexCache.set(pool, map); }
  if (map.size >= MAX_CACHED_WORKSPACES && !map.has(workspaceId)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(workspaceId, { sig, docs, at: Date.now() });
}

export class ProjectMemoryStore {
  constructor(private readonly pool: ProPool, private readonly workspaceId: string) {}

  /** Upsert by (project, normalized title): saving the same lesson twice refines it instead of duplicating it. */
  async save(scope: TrustedScope, input: MemoryInput) {
    const saved = await proTransaction(this.pool, tx => saveProjectMemoryInTransaction(this.pool, tx, this.workspaceId, scope, input));
    invalidateIndex(this.pool, this.workspaceId);
    return saved;
  }

  private async workspaceSignature(): Promise<string> {
    const res = await this.pool.query(
      "SELECT count(*) AS n, max(revision) AS max_rev, max(updated_at) AS latest, min(expires_at) AS min_exp FROM viper_pro.project_memory WHERE workspace_id=$1",
      [this.workspaceId],
    );
    const row = (res.rows[0] ?? {}) as Record<string, unknown>;
    return `${row.n ?? 0}|${row.max_rev ?? 0}|${iso(row.latest ?? "")}|${row.min_exp == null ? "" : iso(row.min_exp)}`;
  }

  private async workspaceDocs(nowIso: string): Promise<readonly IndexedDoc[]> {
    const sig = await this.workspaceSignature();
    const cached = poolIndexCache.get(this.pool)?.get(this.workspaceId);
    if (cached && cached.sig === sig && Date.now() - cached.at < INDEX_TTL_MS) return cached.docs;
    const result = await this.pool.query(
      `SELECT * FROM viper_pro.project_memory WHERE workspace_id=$1 AND (expires_at IS NULL OR expires_at > $2) ORDER BY updated_at DESC LIMIT ${CANDIDATES}`,
      [this.workspaceId, nowIso],
    );
    const docs = buildDocs(result.rows.map(row => toCandidate(row as Record<string, unknown>)));
    cacheWorkspaceIndex(this.pool, this.workspaceId, sig, docs);
    return docs;
  }

  async search(query: string, options: { project?: string | undefined; kind?: string | undefined; limit?: number | undefined } = {}) {
    const nowIso = new Date().toISOString();
    const project = options.project ? projectId(options.project) : undefined;
    const kind = options.kind ? z.enum(MEMORY_KINDS).parse(options.kind) : undefined;
    const allDocs = await this.workspaceDocs(nowIso);
    const filtered = allDocs.filter(doc =>
      (doc.item.expiresAt == null || doc.item.expiresAt > nowIso)
      && (!project || doc.item.project === project)
      && (!kind || doc.item.kind === kind),
    );
    const limit = Math.min(Math.max(options.limit ?? 8, 1), 20);
    return { total: filtered.length, items: rankIndexed(filtered, query, limit) };
  }

  async read(id: string) {
    const result = await this.pool.query("SELECT * FROM viper_pro.project_memory WHERE workspace_id=$1 AND id=$2 AND (expires_at IS NULL OR expires_at > $3)",
      [this.workspaceId, z.string().uuid().parse(id), new Date().toISOString()]);
    const row = result.rows[0] as Record<string, unknown> | undefined;
    if (!row) throw new Error("Project memory not found in this workspace");
    return toRecord(row);
  }

  async edit(scope: TrustedScope, id: string, revision: number, body: string, expiresAt: string | null) {
    if (SECRET.test(body)) throw new Error("Project memory must not contain secrets or credentials");
    const now = new Date().toISOString(), expiry = checkedExpiry(expiresAt, now);
    const result = await this.pool.query(`UPDATE viper_pro.project_memory
      SET body=$4,expires_at=$5,updated_by=$6,updated_at=$7,revision=revision+1
      WHERE workspace_id=$1 AND id=$2 AND revision=$3 AND (expires_at IS NULL OR expires_at > $7) RETURNING *`,
    [this.workspaceId, id, revision, body, expiry, scope.actorId, now]);
    const saved = result.rows[0] as Record<string, unknown> | undefined;
    if (saved) invalidateIndex(this.pool, this.workspaceId);
    return saved ? toRecord(saved) : null;
  }

  async removeRevision(id: string, revision: number) {
    const result = await this.pool.query("DELETE FROM viper_pro.project_memory WHERE workspace_id=$1 AND id=$2 AND revision=$3",
      [this.workspaceId, id, revision]);
    if (result.rowCount === 1) invalidateIndex(this.pool, this.workspaceId);
    return result.rowCount === 1;
  }

  async forget(id: string, revision: number) {
    if (!await this.removeRevision(z.string().uuid().parse(id), revision)) throw new Error("Project memory not found at this revision");
    return { id, forgotten: true };
  }
}
