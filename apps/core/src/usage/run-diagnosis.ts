import type { FastifyInstance } from "fastify";
import { scopeFromAuthenticatedIdentity, type EngineHttpOptions, type TrustedScope } from "viper-engine";
import { z } from "zod";
import { bearer, fail } from "../auth/http.js";
import { isSqlite, type ProQuery } from "../runtime/database.js";
import { readPartialKind } from "./partial-outcome.js";

const params = z.object({ runId: z.string().min(1).max(256) });
const activeStatuses = new Set(["queued", "running", "waiting_for_input", "waiting_for_approval", "waiting_for_agents"]);

function diagnosisSql(sqlite: boolean) {
  const column = (key: string) => sqlite ? `${key}_ms` : key;
  const instant = (key: string) => sqlite ? key : `(extract(epoch from ${key}) * 1000)`;
  const duration = (start: string, end: string) => {
    const from = column(start), to = column(end);
    return `CASE WHEN ${to} >= ${from} THEN ${instant(to)} - ${instant(from)} END`;
  };
  const owner = (table: string) => `${table}.actor_id = $1 AND ${table}.app_id = $2 AND ${table}.tenant_key = $3`;
  return `WITH target AS (
    SELECT r.id, r.status, ${instant(`r.${column("created_at")}`)} AS started_ms,
      ${instant(`r.${column("updated_at")}`)} AS updated_ms
    FROM viper_engine.runs r JOIN viper_engine.conversations c ON c.id = r.conversation_id AND ${owner("c")}
    WHERE r.id = $4 AND ${owner("r")} AND c.${column("deleted_at")} IS NULL
  ), model AS (
    SELECT count(*) AS model_calls, count(CASE WHEN m.outcome = 'failed' THEN 1 END) AS model_failures,
      sum(${duration("started_at", "ended_at")}) AS model_ms,
      count(CASE WHEN m.usage_source = 'provider' THEN m.input_tokens END) AS measured_calls,
      sum(CASE WHEN m.usage_source = 'provider' THEN m.input_tokens END) AS input_tokens,
      sum(CASE WHEN m.usage_source = 'provider' AND m.input_tokens IS NOT NULL THEN m.cache_read_tokens END) AS cache_read_tokens,
      count(CASE WHEN m.usage_source = 'provider' AND m.input_tokens IS NOT NULL THEN m.cache_read_tokens END) AS cache_measured_calls
    FROM target r JOIN viper_engine.model_calls m ON m.run_id = r.id
    WHERE ${owner("m")} AND m.outcome <> 'pending'
  ), approval AS (
    SELECT count(${column("decided_at")}) AS approval_count, count(CASE WHEN a.status = 'pending' THEN 1 END) AS pending_approvals,
      sum(${duration("created_at", "decided_at")}) AS approval_ms
    FROM target r JOIN viper_engine.approvals a ON a.run_id = r.id WHERE ${owner("a")}
  ), tool AS (
    SELECT count(${column("settled_at")}) AS tool_attempts, sum(${duration("dispatched_at", "settled_at")}) AS tool_ms
    FROM target r JOIN viper_engine.tool_call_attempts t ON t.run_id = r.id WHERE ${owner("t")}
  )
  SELECT target.*, model.*, approval.*, tool.* FROM target CROSS JOIN model CROSS JOIN approval CROSS JOIN tool`;
}

function count(value: unknown): number {
  return Math.max(0, Math.round(Number(value ?? 0)));
}

function phaseTimes(row: Record<string, unknown>) {
  return { model: count(row.model_ms), approval: count(row.approval_ms), tool: count(row.tool_ms) };
}

function dominantPhase(times: ReturnType<typeof phaseTimes>): keyof typeof times | null {
  const max = Math.max(...Object.values(times));
  const phases = (Object.keys(times) as (keyof typeof times)[]).filter(phase => times[phase] === max);
  return max > 0 && phases.length === 1 ? phases[0]! : null;
}

function modelUsage(row: Record<string, unknown>) {
  const measured = count(row.measured_calls);
  const input = count(row.input_tokens);
  const fullCacheCoverage = measured > 0 && measured === count(row.cache_measured_calls);
  return { modelCalls: count(row.model_calls), modelFailures: count(row.model_failures), measuredCalls: measured,
    inputTokens: measured > 0 ? input : null,
    freshInputTokens: fullCacheCoverage ? Math.max(0, input - count(row.cache_read_tokens)) : null };
}

/** Why a settled partial run is partial, and which tools have calls without a confirmed success. Names and counts only: arguments can hold secrets. */
async function partialDetails(db: ProQuery, scope: TrustedScope, runId: string) {
  const owned = [scope.actorId, scope.appId, scope.tenantId ?? "", runId];
  const [kind, steps] = await Promise.all([
    readPartialKind(db, scope, runId),
    db.query(`SELECT tool_name AS tool, count(CASE WHEN status = 'failed' THEN 1 END) AS failed,
        count(CASE WHEN status = 'unknown' THEN 1 END) AS unconfirmed FROM viper_engine.tool_calls
      WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND run_id = $4 AND status IN ('failed', 'unknown')
      GROUP BY tool_name ORDER BY count(*) DESC, tool_name`, owned),
  ]);
  return { partialKind: kind ?? null,
    unsettledSteps: (steps.rows as Record<string, unknown>[]).map(row => ({ tool: String(row.tool), failed: count(row.failed), unconfirmed: count(row.unconfirmed) })) };
}

/** Aggregate one scoped run in one snapshot. Phase durations sum settled intervals, including overlapping attempts. */
export async function readRunDiagnosis(db: ProQuery, scope: TrustedScope, runId: string, now = Date.now()) {
  const { rows } = await db.query(diagnosisSql(isSqlite(db)), [scope.actorId, scope.appId, scope.tenantId ?? "", runId]);
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row || typeof row.status !== "string") return null;
  const status = row.status;
  const active = activeStatuses.has(status);
  const phases = phaseTimes(row);
  const partial = status === "partial" ? await partialDetails(db, scope, runId) : { partialKind: null, unsettledSteps: [] };
  return { runId, status, active, wallMs: count((active ? now : Number(row.updated_ms)) - Number(row.started_ms)),
    ...modelUsage(row), modelMs: phases.model, approvalCount: count(row.approval_count), pendingApprovals: count(row.pending_approvals),
    approvalWaitMs: phases.approval, toolAttempts: count(row.tool_attempts), toolMs: phases.tool,
    dominantMeasuredPhase: dominantPhase(phases), ...partial };
}

export function registerRunDiagnosis(app: FastifyInstance, db: ProQuery, authenticate: EngineHttpOptions["authenticate"]) {
  app.get("/api/pro/runs/:runId/diagnosis", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const token = bearer(request);
    const identity = token ? await authenticate(token).catch(() => undefined) : undefined;
    if (!identity) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    const parsed = params.safeParse(request.params);
    if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", "Invalid run ID.");
    const diagnosis = await readRunDiagnosis(db, scopeFromAuthenticatedIdentity(identity), parsed.data.runId);
    return diagnosis ?? fail(reply, 404, "NOT_FOUND", "Run not found.");
  });
}
