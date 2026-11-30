import { randomUUID } from "node:crypto";
import type { TrustedScope } from "viper-engine";
import { extractText, redactSecrets } from "../conversations/text.js";
import { isSqlite, type ProPool, type ProQuery } from "../runtime/database.js";
import { DREAMING_LIMITS } from "./contracts.js";
import { privateDreamingKey } from "./access.js";

export interface EvidenceOwner {
  readonly scope: TrustedScope;
  readonly workspaceId: string;
}

export interface EvidenceSnapshot {
  readonly conversationId: string;
  readonly grantId: string;
  readonly afterPosition: number;
  readonly throughPosition: number;
}

interface SnapshotRow {
  readonly conversation_id: string;
  readonly grant_id: string;
  readonly position: string | number;
  readonly through_position: string | number;
}
interface MessageRow {
  readonly id: string;
  readonly position: string | number;
  readonly content: unknown;
  readonly at: number | string | Date;
}

function snapshot(row: SnapshotRow): EvidenceSnapshot {
  return { conversationId: row.conversation_id, grantId: row.grant_id,
    afterPosition: Number(row.position), throughPosition: Number(row.through_position) };
}

function ownerParams(owner: EvidenceOwner) {
  const { actorId, appId, tenantId } = owner.scope;
  return [actorId, appId, tenantId ?? "", privateDreamingKey(owner), owner.workspaceId];
}

export function redactDreamingText(text: string) {
  return redactSecrets(text).replace(/\bvps_[A-Za-z0-9_-]{12,}/g, "[REDACTED]");
}

type Excerpt = { readonly id: string; readonly conversationId: string; readonly text: string; readonly observedAt: string };
const excerptBytes = (item: Excerpt) => Buffer.byteLength(JSON.stringify(item)) + 16;

function fitExcerpt(item: Excerpt, maxBytes: number): Excerpt {
  const points = Array.from(item.text);
  let low = 0, high = points.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = { ...item, text: points.slice(0, mid).join("") };
    if (excerptBytes(candidate) <= maxBytes) low = mid;
    else high = mid - 1;
  }
  return { ...item, text: points.slice(0, low).join("") };
}

function excerptFor(row: MessageRow, source: EvidenceSnapshot, bytes: number, maxBytes: number) {
  const text = redactDreamingText(extractText(row.content)).slice(0, 2_000);
  const full = { id: row.id, conversationId: source.conversationId, text, observedAt: new Date(row.at).toISOString() };
  if (!text) return { item: full, size: 0 };
  const item = bytes === 0 && excerptBytes(full) > maxBytes ? fitExcerpt(full, maxBytes) : full;
  return item.text ? { item, size: excerptBytes(item) } : null;
}

function pageFromRows(rows: readonly MessageRow[], source: EvidenceSnapshot, maxBytes: number) {
  const items = [];
  let scanPosition = source.afterPosition;
  let bytes = 0;
  for (const row of rows.slice(0, DREAMING_LIMITS.sourceItems)) {
    const excerpt = excerptFor(row, source, bytes, maxBytes);
    if (!excerpt || bytes + excerpt.size > maxBytes) break;
    scanPosition = Number(row.position);
    bytes += excerpt.size;
    if (excerpt.size) items.push(excerpt.item);
  }
  const hasMore = scanPosition < Number(rows.at(-1)?.position ?? 0);
  return { items, nextPosition: hasMore ? scanPosition : source.throughPosition, hasMore };
}

/** Grants are explicit and scoped. The source is checked again on every read and cursor update. */
export class DreamingEvidenceStore {
  constructor(private readonly db: ProPool, private readonly now: () => number = Date.now) {}

  private get accessible() {
    const deleted = isSqlite(this.db) ? "deleted_at_ms" : "deleted_at";
    return `c.actor_id = $1 AND c.app_id = $2 AND c.tenant_key = $3 AND c.kind = 'chat' AND c.${deleted} IS NULL
      AND EXISTS (SELECT 1 FROM viper_pro.workspaces w WHERE w.id = $5 AND w.actor_id = $1
        AND w.app_id = $2 AND w.tenant_key = $3 AND w.kind = 'private')`;
  }

  async grant(owner: EvidenceOwner, conversationId: string): Promise<boolean> {
    const { rows } = await this.db.query(`INSERT INTO viper_pro.dreaming_sources (owner_key, conversation_id, grant_id, granted_at)
      SELECT $4, c.id, $7, $8 FROM viper_engine.conversations c WHERE ${this.accessible} AND c.id = $6
      ON CONFLICT (owner_key, conversation_id) DO UPDATE SET owner_key = excluded.owner_key
      RETURNING grant_id`, [...ownerParams(owner), conversationId, randomUUID(), this.now()]);
    return rows.length > 0;
  }

  async revoke(owner: EvidenceOwner, conversationId: string): Promise<void> {
    await this.db.query("DELETE FROM viper_pro.dreaming_sources WHERE owner_key = $1 AND conversation_id = $2",
      [privateDreamingKey(owner), conversationId]);
  }

  async snapshots(owner: EvidenceOwner, after: string | null, limit: number, pending = false): Promise<readonly EvidenceSnapshot[]> {
    const pendingOnly = pending ? "AND c.next_message_position > s.position" : "";
    const order = pending ? "s.last_scanned_at, s.conversation_id" : "s.conversation_id";
    const { rows } = await this.db.query(`SELECT s.conversation_id, s.grant_id, s.position, c.next_message_position AS through_position
      FROM viper_pro.dreaming_sources s JOIN viper_engine.conversations c ON c.id = s.conversation_id
      WHERE ${this.accessible} AND s.owner_key = $4 AND s.conversation_id > $6 ${pendingOnly}
      ORDER BY ${order} LIMIT $7`, [...ownerParams(owner), after ?? "", Math.min(51, Math.max(1, limit))]);
    return (rows as unknown as SnapshotRow[]).map(snapshot);
  }

  async read(owner: EvidenceOwner, source: EvidenceSnapshot, maxBytes: number = DREAMING_LIMITS.inputBytes) {
    const at = isSqlite(this.db) ? "created_at_ms" : "created_at";
    const { rows } = await this.db.query(`SELECT m.id, m.position, m.content, m.${at} AS at
      FROM viper_pro.dreaming_sources s JOIN viper_engine.conversations c ON c.id = s.conversation_id
      LEFT JOIN viper_engine.messages m ON m.conversation_id = c.id
        AND m.actor_id = $1 AND m.app_id = $2 AND m.tenant_key = $3 AND m.role = 'user'
        AND m.position > $8 AND m.position <= $9
        AND NOT EXISTS (SELECT 1 FROM viper_pro.followups f WHERE f.run_id = m.run_id)
      WHERE ${this.accessible} AND s.owner_key = $4 AND c.id = $6 AND s.grant_id = $7 AND s.position = $8
        AND c.next_message_position >= $9
      ORDER BY m.position LIMIT $10`, [...ownerParams(owner), source.conversationId, source.grantId,
      source.afterPosition, source.throughPosition, DREAMING_LIMITS.sourceItems + 1]);
    if (!rows.length) return null;
    return pageFromRows((rows as unknown as MessageRow[]).filter(row => row.id !== null), source, maxBytes);
  }

  async isGranted(owner: EvidenceOwner, source: Pick<EvidenceSnapshot, "conversationId" | "grantId">, cursor?: number) {
    const position = cursor === undefined ? "" : "AND s.position = $8";
    const { rows } = await this.db.query(`SELECT 1 FROM viper_pro.dreaming_sources s
      JOIN viper_engine.conversations c ON c.id = s.conversation_id
      WHERE ${this.accessible} AND s.owner_key = $4 AND c.id = $6 AND s.grant_id = $7 ${position}`,
    [...ownerParams(owner), source.conversationId, source.grantId, ...(cursor === undefined ? [] : [cursor])]);
    return rows.length > 0;
  }

  /** Hold the grant, conversation and workspace until the review transaction commits. */
  async lockGranted(query: ProQuery, owner: EvidenceOwner, source: Pick<EvidenceSnapshot, "conversationId" | "grantId">) {
    const lock = isSqlite(this.db) ? "" : "FOR UPDATE OF s, c, w";
    const { rows } = await query.query(`SELECT s.grant_id FROM viper_pro.dreaming_sources s
      JOIN viper_engine.conversations c ON c.id = s.conversation_id
      JOIN viper_pro.workspaces w ON w.id = $5
      WHERE ${this.accessible} AND s.owner_key = $4 AND c.id = $6 AND s.grant_id = $7 ${lock}`,
    [...ownerParams(owner), source.conversationId, source.grantId]);
    return rows.length > 0;
  }

  async lockMessage(query: ProQuery, owner: EvidenceOwner, id: string) {
    const lock = isSqlite(this.db) ? "" : "FOR SHARE OF m";
    const { rows } = await query.query(`SELECT m.id FROM viper_engine.messages m
      JOIN viper_engine.conversations c ON c.id = m.conversation_id
      JOIN viper_pro.dreaming_sources s ON s.conversation_id = c.id AND s.owner_key = $4
      WHERE ${this.accessible} AND m.id = $6 AND m.actor_id = $1 AND m.app_id = $2
        AND m.tenant_key = $3 AND m.role = 'user'
        AND NOT EXISTS (SELECT 1 FROM viper_pro.followups f WHERE f.run_id = m.run_id) ${lock}`,
    [...ownerParams(owner), id]);
    return rows.length > 0;
  }

  async message(owner: EvidenceOwner, source: Pick<EvidenceSnapshot, "conversationId" | "grantId">, id: string) {
    const at = isSqlite(this.db) ? "created_at_ms" : "created_at";
    const { rows } = await this.db.query(`SELECT m.id, m.conversation_id, m.content, m.${at} AS at
      FROM viper_engine.messages m JOIN viper_engine.conversations c ON c.id = m.conversation_id
      JOIN viper_pro.dreaming_sources s ON s.conversation_id = c.id AND s.owner_key = $4
      WHERE ${this.accessible} AND c.id = $6 AND s.grant_id = $7 AND m.id = $8
        AND m.actor_id = $1 AND m.app_id = $2 AND m.tenant_key = $3 AND m.role = 'user'
        AND NOT EXISTS (SELECT 1 FROM viper_pro.followups f WHERE f.run_id = m.run_id)`,
    [...ownerParams(owner), source.conversationId, source.grantId, id]);
    const row = rows[0] as { id: string; conversation_id: string; content: unknown; at: number | string | Date } | undefined;
    return row ? { id: row.id, conversationId: row.conversation_id, text: redactDreamingText(extractText(row.content)).slice(0, 2_000),
      observedAt: new Date(row.at).toISOString() } : null;
  }

  /** Call only after the proposals for this page have been durably reconciled. */
  async advance(owner: EvidenceOwner, source: EvidenceSnapshot, position: number, query: ProQuery = this.db): Promise<boolean> {
    if (!Number.isSafeInteger(position) || position < source.afterPosition || position > source.throughPosition) return false;
    const { rows } = await query.query(`UPDATE viper_pro.dreaming_sources SET position = $9, last_scanned_at = $10
      WHERE owner_key = $4 AND conversation_id = $6 AND grant_id = $7 AND position = $8
        AND EXISTS (SELECT 1 FROM viper_engine.conversations c WHERE ${this.accessible} AND c.id = $6
          AND c.next_message_position >= $9)
      RETURNING grant_id`, [...ownerParams(owner), source.conversationId, source.grantId, source.afterPosition, position, this.now()]);
    return rows.length > 0;
  }
}
