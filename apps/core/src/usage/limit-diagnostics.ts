import type { EngineHttpOptions, TrustedScope } from "viper-engine";
import { scopeFromAuthenticatedIdentity } from "viper-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bearer, fail } from "../auth/http.js";
import { isSqlite, type ProQuery } from "../runtime/database.js";

const ids = z.object({ conversationId: z.string().min(1).max(256), messageId: z.string().min(1).max(256) });
const limitReasons = new Set(["token_limit", "context_input_limit", "model_output_limit", "tool_output_limit", "total_output_limit",
  "step_limit", "tool_call_limit", "model_call_limit", "repetition_limit", "correction_limit", "tool_search_limit", "deadline_exceeded"]);

function count(value: unknown): number | null {
  if ((typeof value !== "number" && typeof value !== "string") || value === "") return null;
  const result = Number(value);
  return Number.isSafeInteger(result) && result >= 0 ? result : null;
}

function cause(reason: string, used: number | null, max: number | null) {
  if (reason !== "token_limit") return reason;
  if (used === null || max === null) return "token_limit";
  return used > max ? "token_budget_exceeded" : "token_preflight";
}

function usageQuery(db: ProQuery, scope: readonly unknown[], runId: unknown) {
  return db.query(`SELECT COUNT(input_tokens) AS measured_calls,
      SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens, SUM(cache_read_tokens) AS cached_tokens
    FROM viper_engine.model_calls WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND run_id = $4
      AND usage_source = 'provider'`, [...scope, runId]);
}

/** A persisted limit notice belongs to one run, even after the conversation is continued. */
export async function readLimitDiagnostics(db: ProQuery, scope: TrustedScope, conversationId: string, messageId: string) {
  const owner = [scope.actorId, scope.appId, scope.tenantId ?? ""];
  const sqlite = isSqlite(db);
  const leaf = (column: string, path: string) => sqlite ? `json_extract(${column}, '$.${path}')` : `${column} #>> '{${path.replaceAll(".", ",")}}'`;
  const result = await db.query(`SELECT r.id AS run_id, ${leaf("e.payload", "reason")} AS reason,
      ${leaf("s.state", "budget.chargedTokens")} AS used_tokens, ${leaf("s.state", "limits.maxTotalTokens")} AS max_tokens,
      ${leaf("s.state", "contextBudget.windowTokens")} AS context_window
    FROM viper_engine.messages m JOIN viper_engine.conversations c ON c.id = m.conversation_id
      AND c.actor_id = m.actor_id AND c.app_id = m.app_id AND c.tenant_key = m.tenant_key
    JOIN viper_engine.runs r ON r.id = m.run_id AND r.conversation_id = m.conversation_id
      AND r.actor_id = m.actor_id AND r.app_id = m.app_id AND r.tenant_key = m.tenant_key
    JOIN viper_engine.run_events e ON e.run_id = r.id AND e.sequence = r.last_event_sequence AND e.type IN ('run.partial','run.failed')
    LEFT JOIN viper_engine.runtime_checkpoints s ON s.run_id = r.id
    WHERE m.actor_id = $1 AND m.app_id = $2 AND m.tenant_key = $3 AND m.conversation_id = $4 AND m.id = $5
      AND m.role = 'assistant' AND c.${sqlite ? "deleted_at_ms" : "deleted_at"} IS NULL AND ${leaf("e.payload", "messageId")} = m.id`,
    [...owner, conversationId, messageId]);
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (!row || typeof row.reason !== "string" || !limitReasons.has(row.reason)) return null;
  const used = count(row.used_tokens), max = count(row.max_tokens);
  const usage = (await usageQuery(db, owner, row.run_id)).rows[0] as Record<string, unknown>;
  return { cause: cause(row.reason, used, max), usedTokens: used, maxTokens: max, contextWindow: count(row.context_window),
    inputTokens: count(usage.input_tokens), outputTokens: count(usage.output_tokens), cachedInputTokens: count(usage.cached_tokens),
    measuredCalls: count(usage.measured_calls) ?? 0 };
}

export function registerLimitDiagnostics(app: FastifyInstance, db: ProQuery, authenticate: EngineHttpOptions["authenticate"]) {
  app.get("/api/pro/conversations/:conversationId/limit-diagnostics/:messageId", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const token = bearer(request);
    const identity = token ? await authenticate(token).catch(() => undefined) : undefined;
    if (!identity) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    const parsed = ids.safeParse(request.params);
    if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", "Invalid conversation or message ID.");
    const data = await readLimitDiagnostics(db, scopeFromAuthenticatedIdentity(identity), parsed.data.conversationId, parsed.data.messageId);
    return data ?? fail(reply, 404, "NOT_FOUND", "Run limit details not found.");
  });
}
