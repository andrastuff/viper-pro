import type { TrustedScope } from "viper-engine";
import { isSqlite } from "../runtime/database.js";

/** Only query() is used; the dialect tag (SQLite pools have one) picks the time column. */
interface Queryable { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }>; readonly dialect?: string }

export interface ModelUsageRow {
  readonly provider: string;
  readonly model: string;
  readonly calls: number;
  readonly failed: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  /** Share of input tokens served from the prompt cache (cheaper, and lighter on a Claude Pro quota); null without input. */
  readonly cacheHitRatio: number | null;
}

const DAY_MS = 86_400_000;
const num = (value: unknown) => { const parsed = Number(value ?? 0); return Number.isFinite(parsed) ? parsed : 0; };

/**
 * Model calls and tokens per model for the caller's own runs over the last `days` days, read from the engine's ledger
 * (viper_engine.model_calls records provider usage for every call, including cache reads and writes). The question
 * "does this use too many tokens?" gets numbers instead of guesses. Works on SQLite and PostgreSQL.
 */
export async function usageSummary(db: Queryable, scope: TrustedScope, input: { days?: number; now?: number } = {}) {
  const requested = Number.isFinite(input.days) ? Math.round(input.days as number) : 7;
  const days = Math.min(90, Math.max(1, requested));
  const since = (input.now ?? Date.now()) - days * DAY_MS;
  // The engine stores call times as epoch ms on SQLite and as timestamptz on PostgreSQL.
  const cutoff = isSqlite(db as Parameters<typeof isSqlite>[0]) ? "started_at_ms >= $4" : "started_at >= to_timestamp($4 / 1000.0)";
  const result = await db.query(`SELECT provider, model, count(*) AS calls,
      sum(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) AS failed,
      sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
      sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens
    FROM viper_engine.model_calls
    WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND ${cutoff}
    GROUP BY provider, model ORDER BY coalesce(sum(input_tokens), 0) DESC`, [scope.actorId, scope.appId, scope.tenantId ?? "", since]);
  const models: ModelUsageRow[] = result.rows.map((value) => {
    const row = value as Record<string, unknown>;
    const inputTokens = num(row.input_tokens);
    const cacheReadTokens = num(row.cache_read_tokens);
    return { provider: String(row.provider), model: String(row.model), calls: num(row.calls), failed: num(row.failed),
      inputTokens, outputTokens: num(row.output_tokens), cacheReadTokens, cacheWriteTokens: num(row.cache_write_tokens),
      cacheHitRatio: inputTokens > 0 ? Math.round((cacheReadTokens / inputTokens) * 1000) / 1000 : null };
  });
  const total = models.reduce((sum, row) => ({ calls: sum.calls + row.calls, failed: sum.failed + row.failed,
    inputTokens: sum.inputTokens + row.inputTokens, outputTokens: sum.outputTokens + row.outputTokens,
    cacheReadTokens: sum.cacheReadTokens + row.cacheReadTokens }), { calls: 0, failed: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 });
  return { days, since: new Date(since).toISOString(), models, total };
}

export interface ToolUsageRow {
  readonly tool: string;
  readonly calls: number;
  /** Distinct runs that called the tool, and that as a share of all runs in the period. */
  readonly runs: number;
  readonly runShare: number | null;
  readonly failed: number;
}

/**
 * Which tools the caller's runs actually use. With tool discovery on, calling a tool that is not pinned loads it and changes the
 * model's tool list, which throws away the provider's prompt cache for the whole conversation (measured: ~280k tokens rewritten on
 * that step). Pin what many runs use; leave rare tools to discovery. Ordered by the number of runs using the tool.
 */
export async function usageByTool(db: Queryable, scope: TrustedScope, input: { days?: number; limit?: number; now?: number } = {}) {
  const requested = Number.isFinite(input.days) ? Math.round(input.days as number) : 7;
  const days = Math.min(90, Math.max(1, requested));
  const limit = Math.min(100, Math.max(1, Number.isFinite(input.limit) ? Math.round(input.limit as number) : 40));
  const since = (input.now ?? Date.now()) - days * DAY_MS;
  const sqlite = isSqlite(db as Parameters<typeof isSqlite>[0]);
  const toolCutoff = sqlite ? "created_at_ms >= $4" : "created_at >= to_timestamp($4 / 1000.0)";
  const modelCutoff = sqlite ? "started_at_ms >= $4" : "started_at >= to_timestamp($4 / 1000.0)";
  const result = await db.query(`SELECT tool_name, count(*) AS calls, count(DISTINCT run_id) AS runs,
      sum(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
      (SELECT count(DISTINCT run_id) FROM viper_engine.model_calls WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND ${modelCutoff}) AS total_runs
    FROM viper_engine.tool_calls
    WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND ${toolCutoff}
    GROUP BY tool_name ORDER BY count(DISTINCT run_id) DESC, count(*) DESC LIMIT ${limit}`, [scope.actorId, scope.appId, scope.tenantId ?? "", since]);
  let totalRuns = 0;
  const tools: ToolUsageRow[] = result.rows.map((value) => {
    const row = value as Record<string, unknown>;
    totalRuns = Math.max(totalRuns, num(row.total_runs));
    return { tool: String(row.tool_name), calls: num(row.calls), runs: num(row.runs), runShare: null, failed: num(row.failed) };
  }).map(row => ({ ...row, runShare: totalRuns > 0 ? Math.round((row.runs / totalRuns) * 1000) / 1000 : null }));
  return { days, since: new Date(since).toISOString(), totalRuns, tools };
}

export interface CallUsageRow {
  readonly n: number;
  /** Engine id of the call; matches the prefix probe record of the same call. */
  readonly modelCallId: string;
  readonly outcome: string;
  /** Milliseconds since the previous call of this run started (null for the first): a gap above the cache TTL explains a full rewrite. */
  readonly gapMs: number | null;
  readonly durationMs: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  /** cacheWrite / input: ~0 on a healthy step (only the new tail is written), ~1 right after a cache miss. */
  readonly writeShare: number | null;
  readonly failureCode?: string;
  readonly failureDetail?: string;
}

function nullableNum(value: unknown): number | null {
  return value === null || value === undefined ? null : num(value);
}

function toCallUsageRow(row: Record<string, unknown>, index: number, previous: number | null): CallUsageRow {
  const start = nullableNum(row.started_ms);
  const end = nullableNum(row.ended_ms);
  const inputTokens = num(row.input_tokens), cacheWriteTokens = num(row.cache_write_tokens);
  const gapMs = previous !== null && start !== null ? Math.max(0, Math.round(start - previous)) : null;
  const durationMs = start !== null && end !== null ? Math.max(0, Math.round(end - start)) : null;
  const writeShare = inputTokens > 0 ? Math.round((cacheWriteTokens / inputTokens) * 1000) / 1000 : null;
  return {
    n: index + 1, modelCallId: String(row.id ?? ""), outcome: String(row.outcome), gapMs, durationMs,
    inputTokens, outputTokens: num(row.output_tokens), cacheReadTokens: num(row.cache_read_tokens), cacheWriteTokens, writeShare,
    ...(row.failure_code ? { failureCode: String(row.failure_code) } : {}),
    ...(row.failure_detail ? { failureDetail: String(row.failure_detail).slice(0, 300) } : {}),
  };
}

/**
 * Every model call of ONE run, in order, with the gap since the previous call. A healthy loop writes only the new tail to the
 * prompt cache each step; a full rewrite right after a long gap means the TTL expired, a full rewrite on every step means the
 * prompt prefix changes between steps (tools, system text, compaction). Restricted to the caller's own run.
 */
export async function usageByCall(db: Queryable, scope: TrustedScope, input: { runId: string; limit?: number }) {
  const limit = Math.min(200, Math.max(1, Number.isFinite(input.limit) ? Math.round(input.limit as number) : 60));
  const sqlite = isSqlite(db as Parameters<typeof isSqlite>[0]);
  const started = sqlite ? "started_at_ms" : "(extract(epoch from started_at) * 1000)";
  const ended = sqlite ? "ended_at_ms" : "(extract(epoch from ended_at) * 1000)";
  const result = await db.query(`SELECT id, outcome, ${started} AS started_ms, ${ended} AS ended_ms, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, failure_code, failure_detail
    FROM viper_engine.model_calls
    WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND run_id = $4
    ORDER BY ${started} ASC LIMIT ${limit}`, [scope.actorId, scope.appId, scope.tenantId ?? "", input.runId]);
  let previous: number | null = null;
  const calls: CallUsageRow[] = result.rows.map((value, index) => {
    const row = value as Record<string, unknown>;
    const call = toCallUsageRow(row, index, previous);
    const start = nullableNum(row.started_ms);
    if (start !== null) previous = start;
    return call;
  });
  return { runId: input.runId, calls };
}

export interface RunEventRow {
  readonly sequence: number;
  readonly type: string;
  readonly stepId: string | null;
  readonly modelCallId: string | null;
  readonly toolCallId: string | null;
  readonly payload: unknown;
}

function parsePayload(value: unknown): unknown {
  if (typeof value !== "string") return value ?? null;
  try { return JSON.parse(value); } catch { return value; }
}

/**
 * Run status and recent run_events (e.g. run.failed reason) for ONE run, scoped to the caller.
 * Lets the agent diagnose a failed run in a single tool call instead of ad-hoc DB queries.
 */
export async function runDiagnostics(db: Queryable, scope: TrustedScope, input: { runId: string; eventLimit?: number }) {
  const limit = Math.min(50, Math.max(1, Number.isFinite(input.eventLimit) ? Math.round(input.eventLimit as number) : 20));
  const params = [scope.actorId, scope.appId, scope.tenantId ?? "", input.runId];
  const [runRes, evRes] = await Promise.all([
    db.query(`SELECT id, status, revision FROM viper_engine.runs WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND id = $4 LIMIT 1`, params),
    db.query(`SELECT sequence, type, step_id, model_call_id, tool_call_id, payload FROM viper_engine.run_events
      WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND run_id = $4 ORDER BY sequence DESC LIMIT ${limit}`, params),
  ]);
  const runRow = runRes.rows[0] as Record<string, unknown> | undefined;
  const run = runRow ? { id: String(runRow.id), status: String(runRow.status), revision: num(runRow.revision) } : null;
  const events: RunEventRow[] = [...evRes.rows].reverse().map((value) => {
    const row = value as Record<string, unknown>;
    return {
      sequence: num(row.sequence),
      type: String(row.type),
      stepId: row.step_id ? String(row.step_id) : null,
      modelCallId: row.model_call_id ? String(row.model_call_id) : null,
      toolCallId: row.tool_call_id ? String(row.tool_call_id) : null,
      payload: parsePayload(row.payload),
    };
  });
  return { run, events };
}

export interface RunToolCallRow {
  readonly id: string;
  readonly stepId: string | null;
  readonly toolName: string;
  readonly status: string;
  readonly attempts: number;
  readonly outcomeSummary?: string;
}

function summarizeOutcome(raw: unknown): string | undefined {
  const parsed = parsePayload(raw);
  if (parsed === null || parsed === undefined) return undefined;
  const text = typeof parsed === "string" ? parsed : JSON.stringify(parsed);
  return text ? text.slice(0, 300) : undefined;
}

/**
 * Recent tool_calls of one run (chronological, bounded, without arguments/evidence) so failed tool calls can be diagnosed in one call.
 */
export async function runToolDiagnostics(db: Queryable, scope: TrustedScope, input: { runId: string; limit?: number }) {
  const limit = Math.min(50, Math.max(1, Number.isFinite(input.limit) ? Math.round(input.limit as number) : 30));
  const sqlite = isSqlite(db as Parameters<typeof isSqlite>[0]);
  const sql = sqlite
    ? `SELECT t.id, t.step_id, t.tool_name, t.status, t.attempts,
         (SELECT m.content FROM viper_engine.messages m WHERE m.run_id = t.run_id AND m.tool_call_id = t.id AND m.role = 'tool' LIMIT 1) AS outcome
       FROM viper_engine.tool_calls t
       WHERE t.actor_id = $1 AND t.app_id = $2 AND t.tenant_key = $3 AND t.run_id = $4
       ORDER BY t.created_at_ms DESC, t.id DESC LIMIT ${limit}`
    : `SELECT id, step_id, tool_name, status, attempts, outcome
       FROM viper_engine.tool_calls
       WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND run_id = $4
       ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
  const result = await db.query(sql, [scope.actorId, scope.appId, scope.tenantId ?? "", input.runId]);
  const tools: RunToolCallRow[] = [...result.rows].reverse().map((value) => {
    const row = value as Record<string, unknown>;
    const outcomeSummary = summarizeOutcome(row.outcome);
    return {
      id: String(row.id),
      stepId: row.step_id ? String(row.step_id) : null,
      toolName: String(row.tool_name),
      status: String(row.status),
      attempts: num(row.attempts),
      ...(outcomeSummary ? { outcomeSummary } : {}),
    };
  });
  return { tools };
}

export interface RunUsageRow {
  readonly runId: string;
  /** When the run's latest model call started (ISO), so a run can be found by recency, e.g. right after a restart. */
  readonly lastCallAt: string | null;
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Mean / largest input of one call: the per-step context size. Rising maxInput over many calls = tool output piling up. */
  readonly avgInputPerCall: number;
  readonly maxInputPerCall: number;
  readonly cacheHitRatio: number | null;
}

/**
 * The most expensive runs of the caller (by input tokens) over the last `days` days. usageSummary says which model burns the
 * quota; this says which runs, and whether their per-call input is large (context bloat) or the run just made many calls.
 */
export async function usageByRun(db: Queryable, scope: TrustedScope, input: { days?: number; limit?: number; now?: number; order?: "cost" | "recent" } = {}) {
  const requested = Number.isFinite(input.days) ? Math.round(input.days as number) : 7;
  const days = Math.min(90, Math.max(1, requested));
  const limit = Math.min(50, Math.max(1, Number.isFinite(input.limit) ? Math.round(input.limit as number) : 10));
  const since = (input.now ?? Date.now()) - days * DAY_MS;
  const cutoff = isSqlite(db as Parameters<typeof isSqlite>[0]) ? "started_at_ms >= $4" : "started_at >= to_timestamp($4 / 1000.0)";
  const startedMs = isSqlite(db as Parameters<typeof isSqlite>[0]) ? "started_at_ms" : "(extract(epoch from started_at) * 1000)";
  const orderBy = input.order === "recent" ? `max(${startedMs}) DESC` : "coalesce(sum(input_tokens), 0) DESC";
  const result = await db.query(`SELECT run_id, count(*) AS calls, sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
      max(input_tokens) AS max_input, sum(cache_read_tokens) AS cache_read_tokens, max(${startedMs}) AS last_ms
    FROM viper_engine.model_calls
    WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND ${cutoff}
    GROUP BY run_id ORDER BY ${orderBy} LIMIT ${limit}`, [scope.actorId, scope.appId, scope.tenantId ?? "", since]);
  const runs: RunUsageRow[] = result.rows.map((value) => {
    const row = value as Record<string, unknown>;
    const calls = num(row.calls), inputTokens = num(row.input_tokens), cacheRead = num(row.cache_read_tokens);
    const last = row.last_ms === null || row.last_ms === undefined ? NaN : num(row.last_ms);
    return { runId: String(row.run_id), lastCallAt: Number.isFinite(last) && last > 0 ? new Date(last).toISOString() : null, calls, inputTokens, outputTokens: num(row.output_tokens),
      avgInputPerCall: calls > 0 ? Math.round(inputTokens / calls) : 0, maxInputPerCall: num(row.max_input),
      cacheHitRatio: inputTokens > 0 ? Math.round((cacheRead / inputTokens) * 1000) / 1000 : null };
  });
  return { days, since: new Date(since).toISOString(), runs };
}
