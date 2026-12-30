import type { FastifyInstance } from "fastify";
import { scopeFromAuthenticatedIdentity, type EngineHttpOptions, type TrustedScope } from "viper-engine";
import { z } from "zod";
import { bearer, fail } from "../auth/http.js";
import { isSqlite, type ProQuery } from "../runtime/database.js";
import { registerLimitDiagnostics } from "./limit-diagnostics.js";
import { registerPartialAnswers } from "./partial-answers.js";
import { registerRunDiagnosis } from "./run-diagnosis.js";

const params = z.object({ conversationId: z.string().min(1).max(256) });
const totalsCols = (p: string) =>
  `count(*) AS ${p}_calls, count(tokens) AS ${p}_reported, sum(tokens) AS ${p}_tokens, ` +
  `sum(input_tokens) AS ${p}_input, sum(output_tokens) AS ${p}_output, ` +
  `sum(cache_read_tokens) AS ${p}_cache_read, sum(cache_write_tokens) AS ${p}_cache_write, ` +
  `sum(cache_input_tokens) AS ${p}_cache_input`;

function tokenCount(value: unknown): number | null {
  if ((typeof value !== "number" && typeof value !== "string") || value === "") return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

function readTotals(row: Record<string, unknown>, scope: "run" | "chat") {
  return {
    tokens: tokenCount(row[`${scope}_tokens`]),
    calls: tokenCount(row[`${scope}_calls`]) ?? 0,
    reportedCalls: tokenCount(row[`${scope}_reported`]) ?? 0,
    inputTokens: tokenCount(row[`${scope}_input`]),
    outputTokens: tokenCount(row[`${scope}_output`]),
    cacheReadTokens: tokenCount(row[`${scope}_cache_read`]),
    cacheWriteTokens: tokenCount(row[`${scope}_cache_write`]),
    cacheInputTokens: tokenCount(row[`${scope}_cache_input`]),
  };
}

function readContext(row: Record<string, unknown>) {
  if (Number(row.has_checkpoint) !== 1) return null;
  return {
    windowTokens: tokenCount(row.ctx_window),
    compactAtTokens: tokenCount(row.ctx_compact_at),
    inputMessages: tokenCount(row.ctx_input_msgs),
    selectedMessages: tokenCount(row.ctx_selected_msgs),
    omittedMessages: tokenCount(row.ctx_omitted_msgs),
    intraTurnCount: tokenCount(row.ctx_intra_turn) ?? 0,
  };
}

function readLastInput(row: Record<string, unknown>) {
  if (typeof row.model !== "string") return null;
  return {
    model: row.model,
    tokens: tokenCount(row.input_tokens),
    cacheReadTokens: tokenCount(row.last_cache_read),
    cacheWriteTokens: tokenCount(row.last_cache_write),
  };
}

function buildUsageSql(sqlite: boolean) {
  const created = sqlite ? "created_at_ms" : "created_at";
  const ended = sqlite ? "ended_at_ms" : "ended_at";
  const started = sqlite ? "started_at_ms" : "started_at";
  const deleted = sqlite ? "deleted_at_ms" : "deleted_at";
  const leaf = (col: string, dotPath: string) =>
    sqlite ? `json_extract(${col}, '$.${dotPath}')` : `${col} #>> '{${dotPath.replaceAll(".", ",")}}'`;
  const intraTurnLen = sqlite
    ? `CASE WHEN rc.run_id IS NOT NULL THEN CASE WHEN json_type(rc.state, '$.contextCheckpoint.intraTurn') = 'array' THEN json_array_length(rc.state, '$.contextCheckpoint.intraTurn') ELSE 0 END END`
    : `CASE WHEN rc.run_id IS NOT NULL THEN CASE WHEN jsonb_typeof(rc.state #> '{contextCheckpoint,intraTurn}') = 'array' THEN jsonb_array_length(rc.state #> '{contextCheckpoint,intraTurn}') ELSE 0 END END`;
  return `WITH visible AS (
      SELECT id FROM viper_engine.conversations
      WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND id = $4 AND ${deleted} IS NULL
    ), roots AS (
      SELECT r.id, r.${created} AS created,
        CASE WHEN r.status IN ('queued','running','waiting_for_input','waiting_for_approval','waiting_for_agents')
          THEN 1 ELSE 0 END AS active
      FROM visible c JOIN viper_engine.runs r ON r.conversation_id = c.id
      WHERE r.actor_id = $1 AND r.app_id = $2 AND r.tenant_key = $3 AND r.parent_run_id IS NULL
    ), selected AS (
      SELECT id, active FROM roots ORDER BY active DESC, created DESC, id DESC LIMIT 1
    ), settled AS (
      SELECT root.id AS root_id, m.run_id, m.id, m.model, coalesce(m.${ended}, m.${started}) AS finished,
        CASE WHEN m.usage_source = 'provider' THEN m.input_tokens END AS input_tokens,
        CASE WHEN m.usage_source = 'provider' THEN m.output_tokens END AS output_tokens,
        CASE WHEN m.usage_source = 'provider' THEN m.cache_read_tokens END AS cache_read_tokens,
        CASE WHEN m.usage_source = 'provider' THEN m.cache_write_tokens END AS cache_write_tokens,
        CASE WHEN m.usage_source = 'provider' AND m.cache_read_tokens IS NOT NULL THEN m.input_tokens END AS cache_input_tokens,
        CASE WHEN m.usage_source = 'provider' THEN coalesce(m.total_tokens, m.input_tokens + m.output_tokens) END AS tokens
      FROM roots root JOIN viper_engine.runs member ON (member.id = root.id OR member.root_run_id = root.id)
      JOIN viper_engine.model_calls m ON m.run_id = member.id
      WHERE m.actor_id = $1 AND m.app_id = $2 AND m.tenant_key = $3 AND m.outcome <> 'pending'
    ), last_call AS (
      SELECT model, input_tokens, cache_read_tokens AS last_cache_read, cache_write_tokens AS last_cache_write
      FROM settled WHERE run_id = (SELECT id FROM selected)
      ORDER BY finished DESC, id DESC LIMIT 1
    )
    SELECT selected.id AS run_id, selected.active,
      last_call.model, last_call.input_tokens, last_call.last_cache_read, last_call.last_cache_write,
      CASE WHEN rc.run_id IS NOT NULL THEN 1 ELSE 0 END AS has_checkpoint,
      ${leaf("rc.state", "contextBudget.windowTokens")} AS ctx_window,
      ${leaf("rc.state", "contextBudget.compactAtTokens")} AS ctx_compact_at,
      ${leaf("rc.state", "contextCheckpoint.report.inputMessages")} AS ctx_input_msgs,
      ${leaf("rc.state", "contextCheckpoint.report.selectedMessages")} AS ctx_selected_msgs,
      ${leaf("rc.state", "contextCheckpoint.report.omittedMessages")} AS ctx_omitted_msgs,
      ${intraTurnLen} AS ctx_intra_turn,
      run_usage.*, chat_usage.*
    FROM visible LEFT JOIN selected ON TRUE LEFT JOIN last_call ON TRUE
    LEFT JOIN viper_engine.runtime_checkpoints rc
      ON rc.run_id = selected.id AND rc.actor_id = $1 AND rc.app_id = $2 AND rc.tenant_key = $3
    CROSS JOIN (SELECT ${totalsCols("run")} FROM settled WHERE root_id = (SELECT id FROM selected)) run_usage
    CROSS JOIN (SELECT ${totalsCols("chat")} FROM settled) chat_usage`;
}

type ConversationUsage = Awaited<ReturnType<typeof queryConversationUsage>>;
const inflightUsage = new WeakMap<ProQuery, Map<string, Promise<ConversationUsage>>>();

/**
 * Primary run usage includes descendants. The last input refers to the primary agent's latest settled call.
 * Identical requests that arrive while the aggregate query is still running (several tabs, header pill + panel, step
 * reloads) share that one query. Nothing is cached after it settles, so every answer is as fresh as before.
 */
export function readConversationUsage(db: ProQuery, scope: TrustedScope, conversationId: string): Promise<ConversationUsage> {
  let perDb = inflightUsage.get(db);
  if (!perDb) { perDb = new Map(); inflightUsage.set(db, perDb); }
  const key = JSON.stringify([scope.actorId, scope.appId, scope.tenantId ?? "", conversationId]);
  const running = perDb.get(key);
  if (running) return running;
  const started = queryConversationUsage(db, scope, conversationId).finally(() => { perDb.delete(key); });
  perDb.set(key, started);
  return started;
}

async function queryConversationUsage(db: ProQuery, scope: TrustedScope, conversationId: string) {
  const sql = buildUsageSql(isSqlite(db));
  const result = await db.query(sql, [scope.actorId, scope.appId, scope.tenantId ?? "", conversationId]);
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  const lastInput = readLastInput(row);
  return {
    conversation: readTotals(row, "chat"),
    run: typeof row.run_id === "string"
      ? { id: row.run_id, active: Number(row.active) === 1, lastInput, context: readContext(row), ...readTotals(row, "run") }
      : null,
  };
}

export function registerUsageRoutes(app: FastifyInstance, db: ProQuery, authenticate: EngineHttpOptions["authenticate"]) {
  registerLimitDiagnostics(app, db, authenticate);
  registerRunDiagnosis(app, db, authenticate);
  registerPartialAnswers(app, db, authenticate);
  app.get("/api/pro/conversations/:conversationId/token-usage", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const token = bearer(request);
    const identity = token ? await authenticate(token).catch(() => undefined) : undefined;
    if (!identity) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    const validated = params.safeParse(request.params);
    if (!validated.success) return fail(reply, 400, "INVALID_INPUT", "Invalid conversation ID.");
    const usage = await readConversationUsage(db, scopeFromAuthenticatedIdentity(identity), validated.data.conversationId);
    return usage ?? fail(reply, 404, "NOT_FOUND", "Conversation not found.");
  });
}
