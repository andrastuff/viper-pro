import type { FastifyInstance } from "fastify";
import { scopeFromAuthenticatedIdentity, type EngineHttpOptions, type TrustedScope } from "viper-engine";
import { z } from "zod";
import { bearer, fail } from "../../auth/http.js";
import { isSqlite, type ProQuery } from "../../runtime/database.js";

export const TELEGRAM_RUN_DISCOVERY = "/api/pro/telegram/runs";
/** `scheduled`: started by a follow-up, not by a message in Web. A follow-up's run ID is fixed when it is created, so this never lags. */
export type DiscoveredRun = { readonly position: number; readonly runId?: string; readonly scheduled?: boolean };

const query = z.object({ conversationId: z.string().min(1).max(256),
  after: z.coerce.number().int().nonnegative().optional() }).strict();
const settled = new Set(["completed", "partial", "failed", "cancelled"]);

/** Each run is ordered by its immutable first message, even when it settles between polls. */
export async function discoverTelegramRun(db: ProQuery, scope: TrustedScope, conversationId: string, after?: number): Promise<DiscoveredRun | null> {
  const deleted = isSqlite(db) ? "deleted_at_ms" : "deleted_at";
  const order = after === undefined ? "DESC" : "ASC";
  const { rows } = await db.query(`SELECT m.position, r.id, r.status,
      CASE WHEN EXISTS (
        SELECT 1 FROM viper_pro.followups f
        JOIN viper_pro.schedule_runs sr ON sr.followup_id=f.id
        JOIN viper_pro.schedules s ON s.id=sr.schedule_id
        WHERE f.run_id=r.id AND s.target IN ('telegram','email')
      ) THEN 1 ELSE 0 END AS dispatched_separately,
      CASE WHEN EXISTS (SELECT 1 FROM viper_pro.followups own WHERE own.run_id=r.id) THEN 1 ELSE 0 END AS scheduled
    FROM viper_engine.conversations c
    JOIN viper_engine.messages m ON m.conversation_id=c.id AND m.position>$5
    JOIN viper_engine.runs r ON r.id=m.run_id AND r.conversation_id=c.id AND r.parent_run_id IS NULL
    WHERE c.id=$1 AND c.actor_id=$2 AND c.app_id=$3 AND c.tenant_key=$4
      AND c.${deleted} IS NULL AND c.kind='chat' AND m.role='user'
      AND m.position=(SELECT MIN(initial.position) FROM viper_engine.messages initial
        WHERE initial.run_id=r.id AND initial.role='user')
    ORDER BY m.position ${order} LIMIT 1`, [conversationId, scope.actorId, scope.appId, scope.tenantId ?? "", after ?? 0]);
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row) return after === undefined ? { position: 0 } : null;
  const position = Number(row.position);
  const baseline = after === undefined && settled.has(String(row.status));
  return baseline || Number(row.dispatched_separately) === 1 ? { position }
    : { position, runId: String(row.id), scheduled: Number(row.scheduled) === 1 };
}

export function registerTelegramRunDiscovery(app: FastifyInstance, db: ProQuery, authenticate: EngineHttpOptions["authenticate"]) {
  app.get(TELEGRAM_RUN_DISCOVERY, async (request, reply) => {
    const parsed = query.safeParse(request.query);
    if (!parsed.success) return fail(reply, 400, "INVALID_REQUEST", "Invalid conversation or cursor");
    const token = bearer(request);
    const identity = token ? await authenticate(token) : undefined;
    if (!identity) return fail(reply, 401, "UNAUTHORIZED", "Authentication required");
    const { conversationId, after } = parsed.data;
    return reply.send({ next: await discoverTelegramRun(db, scopeFromAuthenticatedIdentity(identity), conversationId, after) });
  });
}
