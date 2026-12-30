import type { FastifyInstance } from "fastify";
import { scopeFromAuthenticatedIdentity, type EngineHttpOptions, type TrustedScope } from "viper-engine";
import { z } from "zod";
import { bearer, fail } from "../auth/http.js";
import { isSqlite, type ProQuery } from "../runtime/database.js";
import { partialKind, type PartialKind } from "./partial-outcome.js";

const params = z.object({ conversationId: z.string().min(1).max(256) });

/**
 * The answers in one conversation that came from a partial run, with the reason, so the chat can mark them. Read from the
 * stored closing event: replaying run events stops working after about a day. A remark before a cut-off tool call is not an answer.
 */
export async function readPartialAnswers(db: ProQuery, scope: TrustedScope, conversationId: string): Promise<{ messageId: string; kind: PartialKind }[]> {
  const sqlite = isSqlite(db);
  const field = (name: string) => sqlite ? `json_extract(e.payload, '$.${name}')` : `e.payload #>> '{${name}}'`;
  const { rows } = await db.query(`SELECT m.id AS message_id, ${field("reason")} AS reason FROM viper_engine.runs r
    JOIN viper_engine.conversations c ON c.id = r.conversation_id
      AND c.actor_id = r.actor_id AND c.app_id = r.app_id AND c.tenant_key = r.tenant_key
    JOIN viper_engine.run_events e ON e.run_id = r.id AND e.sequence = r.last_event_sequence AND e.type = 'run.partial'
    JOIN viper_engine.messages m ON m.id = ${field("messageId")} AND m.run_id = r.id AND m.conversation_id = r.conversation_id
      AND m.role = 'assistant' AND m.tool_calls IS NULL
    WHERE r.actor_id = $1 AND r.app_id = $2 AND r.tenant_key = $3 AND r.conversation_id = $4 AND r.status = 'partial'
      AND c.${sqlite ? "deleted_at_ms" : "deleted_at"} IS NULL`, [scope.actorId, scope.appId, scope.tenantId ?? "", conversationId]);
  return (rows as { message_id: unknown; reason: unknown }[]).flatMap(row => {
    const kind = partialKind(typeof row.reason === "string" ? row.reason : undefined);
    return kind ? [{ messageId: String(row.message_id), kind }] : [];
  });
}

export function registerPartialAnswers(app: FastifyInstance, db: ProQuery, authenticate: EngineHttpOptions["authenticate"]) {
  app.get("/api/pro/conversations/:conversationId/partial-answers", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const token = bearer(request);
    const identity = token ? await authenticate(token).catch(() => undefined) : undefined;
    if (!identity) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    const parsed = params.safeParse(request.params);
    if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", "Invalid conversation ID.");
    return { answers: await readPartialAnswers(db, scopeFromAuthenticatedIdentity(identity), parsed.data.conversationId) };
  });
}
