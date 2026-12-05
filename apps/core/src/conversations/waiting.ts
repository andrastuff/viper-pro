import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { scopeFromAuthenticatedIdentity, type TrustedScope } from "viper-engine";

interface Queryable { readonly dialect?: string; query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }> }
type Identify = (request: FastifyRequest) => Promise<Parameters<typeof scopeFromAuthenticatedIdentity>[0] | undefined>;

/**
 * Conversations of this user whose top-level run stopped to ask (waiting_for_input), newest first. The sidebar shows
 * them under "Menunggu jawaban" (PLAN-ASK-USER P3), including scheduled runs nobody is watching. Child runs never ask.
 */
export async function waitingConversations(db: Queryable, scope: TrustedScope): Promise<string[]> {
  const updatedAt = db.dialect === "sqlite" ? "updated_at_ms" : "updated_at";
  const result = await db.query(`SELECT conversation_id FROM viper_engine.runs
    WHERE status = 'waiting_for_input' AND parent_run_id IS NULL AND actor_id = $1 AND app_id = $2 AND tenant_key = $3
    ORDER BY ${updatedAt} DESC LIMIT 50`, [scope.actorId, scope.appId, scope.tenantId ?? ""]);
  return [...new Set(result.rows.map(row => String((row as { conversation_id: unknown }).conversation_id)))];
}

export function registerWaitingRoute(app: FastifyInstance, db: Queryable, identify: Identify) {
  app.get("/api/pro/conversations/waiting", async (request: FastifyRequest, reply: FastifyReply) => {
    const identity = await identify(request);
    if (!identity) return reply.code(401).send();
    reply.header("Cache-Control", "private, no-store");
    return { conversationIds: await waitingConversations(db, scopeFromAuthenticatedIdentity(identity)) };
  });
}
