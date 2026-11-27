import type { TrustedScope } from "viper-engine";
import { isSqlite } from "../runtime/database.js";
import type { QueryableDb } from "../runtime/provisioning.js";
import { extractText } from "../conversations/text.js";
import { behaviorCandidates, type BehaviorReport, type UserMessageRow } from "./behavior.js";

export const USER_MESSAGE_LIMIT = 1500;

/** The caller's own user-role messages from non-deleted chats, newest first (bounded). */
export async function readUserMessages(db: QueryableDb, scope: TrustedScope, days: number): Promise<UserMessageRow[]> {
  const since = Date.now() - days * 24 * 3600 * 1000;
  const sql = isSqlite(db)
    ? `SELECT m.conversation_id, m.content, m.created_at_ms AS at FROM viper_engine.messages m
         JOIN viper_engine.conversations c ON c.id = m.conversation_id AND c.actor_id = m.actor_id AND c.app_id = m.app_id AND c.tenant_key = m.tenant_key
       WHERE m.actor_id = $1 AND m.app_id = $2 AND m.tenant_key = $3 AND m.role = 'user' AND c.deleted_at_ms IS NULL AND c.kind = 'chat'
         AND m.created_at_ms >= $4 ORDER BY m.created_at_ms DESC LIMIT ${USER_MESSAGE_LIMIT}`
    : `SELECT m.conversation_id, m.content, floor(extract(epoch FROM m.created_at) * 1000)::bigint AS at FROM viper_engine.messages m
         JOIN viper_engine.conversations c ON c.id = m.conversation_id AND c.actor_id = m.actor_id AND c.app_id = m.app_id AND c.tenant_key = m.tenant_key
       WHERE m.actor_id = $1 AND m.app_id = $2 AND m.tenant_key = $3 AND m.role = 'user' AND c.deleted_at IS NULL AND c.kind = 'chat'
         AND m.created_at >= to_timestamp($4 / 1000.0) ORDER BY m.created_at DESC LIMIT ${USER_MESSAGE_LIMIT}`;
  const result = await db.query(sql, [scope.actorId, scope.appId, scope.tenantId ?? "", since]);
  return result.rows.map(value => {
    const row = value as Record<string, unknown>;
    return { conversationId: String(row.conversation_id), at: Number(row.at), text: extractText(row.content) };
  });
}

/** Texts of the user's active saved preferences, so already-saved habits are not proposed again. Fails soft. */
export async function readSavedPreferenceTexts(db: QueryableDb, scope: TrustedScope): Promise<string[]> {
  try {
    const result = await db.query(`SELECT m.content FROM viper_engine.memory_notes n JOIN viper_engine.messages m
        ON m.id = n.source_message_id AND m.actor_id = n.actor_id AND m.app_id = n.app_id AND m.tenant_key = n.tenant_key
      WHERE n.actor_id = $1 AND n.app_id = $2 AND n.tenant_key = $3 AND n.status = 'active' LIMIT 200`,
    [scope.actorId, scope.appId, scope.tenantId ?? ""]);
    return result.rows.map(value => extractText((value as Record<string, unknown>).content)).filter(Boolean);
  } catch {
    return [];
  }
}

export async function loadBehaviorReport(db: QueryableDb, scope: TrustedScope, days: number): Promise<BehaviorReport> {
  const [messages, saved] = await Promise.all([readUserMessages(db, scope, days), readSavedPreferenceTexts(db, scope)]);
  return behaviorCandidates(messages, saved);
}

const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_LIMIT = 200;
const cache = new Map<string, { readonly at: number; readonly report: Promise<BehaviorReport> }>();

/** Proactive hints read at most once per 30 minutes per user, so ordinary runs pay no extra query. */
export function cachedBehaviorReport(db: QueryableDb, scope: TrustedScope, now = Date.now()): Promise<BehaviorReport> {
  const key = JSON.stringify([scope.actorId, scope.appId, scope.tenantId ?? ""]);
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.report;
  if (cache.size >= CACHE_LIMIT) { const oldest = cache.keys().next().value; if (oldest !== undefined) cache.delete(oldest); }
  const report = loadBehaviorReport(db, scope, 30);
  report.catch(() => cache.delete(key));
  cache.set(key, { at: now, report });
  return report;
}

/** After the user saves a preference, the next hint must reflect it. */
export function invalidateBehaviorCache(scope?: TrustedScope): void {
  if (!scope) { cache.clear(); return; }
  cache.delete(JSON.stringify([scope.actorId, scope.appId, scope.tenantId ?? ""]));
}
