// Token usage per model, from the engine's own ledger (viper_engine.model_calls): numbers instead of guesses.
import assert from "node:assert/strict";
import test from "node:test";
import { usageByCall, usageByRun, usageByTool, usageSummary } from "../src/usage/summary.ts";

const scope = { actorId: "actor-1", appId: "viper-pro", tenantId: undefined };

function fakeDb(rows, dialect = "sqlite") {
  const queries = [];
  return { ...(dialect ? { dialect } : {}), queries, query: async (sql, values) => { queries.push({ sql, values }); return { rows }; } };
}

test("the time filter matches each engine schema (epoch ms on SQLite, timestamptz on PostgreSQL)", async () => {
  const sqlite = fakeDb([]);
  await usageSummary(sqlite, scope);
  assert.match(sqlite.queries[0].sql, /started_at_ms >= \$4/);
  const postgres = fakeDb([], null); // null, not undefined: undefined would pick the "sqlite" default
  await usageSummary(postgres, scope);
  assert.match(postgres.queries[0].sql, /started_at >= to_timestamp\(\$4 \/ 1000\.0\)/);
  assert.doesNotMatch(postgres.queries[0].sql, /started_at_ms/, "PostgreSQL has no started_at_ms column");
});

test("summarises calls, tokens and cache use per model for the caller only", async () => {
  const db = fakeDb([
    { provider: "anthropic", model: "claude-opus-5-5", calls: "10", failed: "1", input_tokens: "100000", output_tokens: "5000",
      cache_read_tokens: "80000", cache_write_tokens: "10000" },
    { provider: "gemini", model: "gemini-3.8-flash", calls: 4, failed: 4, input_tokens: null, output_tokens: null,
      cache_read_tokens: null, cache_write_tokens: null },
  ]);
  const summary = await usageSummary(db, scope, { days: 7, now: Date.UTC(2026, 10, 26) });
  assert.equal(summary.days, 7);
  const [opus, flash] = summary.models;
  assert.deepEqual(opus, { provider: "anthropic", model: "claude-opus-5-5", calls: 10, failed: 1, inputTokens: 100000,
    outputTokens: 5000, cacheReadTokens: 80000, cacheWriteTokens: 10000, cacheHitRatio: 0.8 });
  assert.equal(flash.inputTokens, 0, "calls without usage count as zero tokens, not NaN");
  assert.equal(flash.cacheHitRatio, null, "no input: ratio unknown, not 0");
  assert.equal(summary.total.calls, 14);
  assert.equal(summary.total.inputTokens, 100000);

  const { sql, values } = db.queries[0];
  assert.match(sql, /viper_engine\.model_calls/);
  assert.match(sql, /actor_id = \$1 AND app_id = \$2 AND tenant_key = \$3/, "only the caller's own runs");
  assert.deepEqual(values.slice(0, 3), ["actor-1", "viper-pro", ""]);
  assert.equal(values[3], Date.UTC(2026, 10, 26) - 7 * 86_400_000);
});

test("usageByRun ranks runs by input and exposes per-call context size", async () => {
  const db = fakeDb([
    { run_id: "run-a", calls: "20", input_tokens: "2000000", output_tokens: "9000", max_input: "180000", cache_read_tokens: "1500000" },
    { run_id: "run-b", calls: 0, input_tokens: null, output_tokens: null, max_input: null, cache_read_tokens: null },
  ]);
  const { runs } = await usageByRun(db, scope, { days: 3, limit: 5, now: Date.UTC(2026, 10, 26) });
  assert.deepEqual(runs[0], { runId: "run-a", lastCallAt: null, calls: 20, inputTokens: 2000000, outputTokens: 9000,
    avgInputPerCall: 100000, maxInputPerCall: 180000, cacheHitRatio: 0.75 });
  assert.equal(runs[1].avgInputPerCall, 0, "no calls: zero, not NaN");
  assert.equal(runs[1].cacheHitRatio, null);
  const { sql, values } = db.queries[0];
  assert.match(sql, /actor_id = \$1 AND app_id = \$2 AND tenant_key = \$3/, "only the caller's own runs");
  assert.match(sql, /LIMIT 5$/);
  assert.equal(values[3], Date.UTC(2026, 10, 26) - 3 * 86_400_000);
});

test("usageByRun order=recent sorts by the latest call and reports lastCallAt; the default stays cost order", async () => {
  const sqlite = fakeDb([{ run_id: "r-new", calls: "2", input_tokens: "10", output_tokens: "1", max_input: "5", cache_read_tokens: "0", last_ms: String(Date.UTC(2026, 10, 26, 19, 0, 0)) }]);
  const { runs } = await usageByRun(sqlite, scope, { order: "recent" });
  assert.equal(runs[0].lastCallAt, "2026-11-26T19:00:00.000Z");
  assert.match(sqlite.queries[0].sql, /ORDER BY max\(started_at_ms\) DESC LIMIT 10$/);
  const postgres = fakeDb([], null);
  await usageByRun(postgres, scope, { order: "recent" });
  assert.match(postgres.queries[0].sql, /ORDER BY max\(\(extract\(epoch from started_at\) \* 1000\)\) DESC/);
  await usageByRun(sqlite, scope, {});
  assert.match(sqlite.queries[1].sql, /ORDER BY coalesce\(sum\(input_tokens\), 0\) DESC/);
  assert.equal((await usageByRun(fakeDb([{ run_id: "x", last_ms: null }]), scope)).runs[0].lastCallAt, null);
});

test("usageByRun clamps limit and period; limit is never interpolated unsanitised", async () => {
  const db = fakeDb([]);
  await usageByRun(db, scope, { limit: 9999 }); assert.match(db.queries[0].sql, /LIMIT 50$/);
  await usageByRun(db, scope, { limit: Number.NaN }); assert.match(db.queries[1].sql, /LIMIT 10$/);
  await usageByRun(db, scope, { limit: -3 }); assert.match(db.queries[2].sql, /LIMIT 1$/);
  assert.equal((await usageByRun(db, scope, { days: 999 })).days, 90);
});

test("usageByCall orders one run's calls and reports the gap and cache-write share per call", async () => {
  const db = fakeDb([
    { id: "mc-1", outcome: "succeeded", started_ms: "1000", ended_ms: "3000", input_tokens: "100000", cache_read_tokens: "0", cache_write_tokens: "100000" },
    { outcome: "succeeded", started_ms: "5000", ended_ms: "6000", input_tokens: "102000", cache_read_tokens: "100000", cache_write_tokens: "2000" },
    { outcome: "failed", started_ms: "400000", ended_ms: null, input_tokens: null, cache_read_tokens: null, cache_write_tokens: null },
  ]);
  const { runId, calls } = await usageByCall(db, scope, { runId: "run-x" });
  assert.equal(runId, "run-x");
  assert.deepEqual(calls[0], { n: 1, modelCallId: "mc-1", outcome: "succeeded", gapMs: null, durationMs: 2000, inputTokens: 100000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 100000, writeShare: 1 });
  assert.equal(calls[1].gapMs, 4000);
  assert.equal(calls[1].writeShare, 0.02, "a healthy step writes only the new tail");
  assert.equal(calls[2].gapMs, 395000, "a gap above the cache TTL explains a full rewrite");
  assert.equal(calls[2].durationMs, null);
  assert.equal(calls[2].writeShare, null, "no tokens: unknown, not NaN");
  const { sql, values } = db.queries[0];
  assert.match(sql, /actor_id = \$1 AND app_id = \$2 AND tenant_key = \$3 AND run_id = \$4/, "only the caller's own run");
  assert.match(sql, /ORDER BY started_at_ms ASC LIMIT 60$/);
  assert.deepEqual(values, ["actor-1", "viper-pro", "", "run-x"]);
});

test("usageByCall uses timestamptz arithmetic on PostgreSQL and clamps the limit", async () => {
  const db = fakeDb([], null);
  await usageByCall(db, scope, { runId: "r", limit: 99999 });
  assert.match(db.queries[0].sql, /extract\(epoch from started_at\) \* 1000/);
  assert.doesNotMatch(db.queries[0].sql, /started_at_ms/);
  assert.match(db.queries[0].sql, /LIMIT 200$/);
});

test("usageByTool ranks tools by the number of runs using them and reports the share of all runs", async () => {
  const db = fakeDb([
    { tool_name: "os_file_read", calls: "120", runs: "40", failed: "2", total_runs: "50" },
    { tool_name: "os_project_check", calls: "30", runs: "10", failed: "5", total_runs: "50" },
    { tool_name: "rare_tool", calls: 1, runs: 1, failed: null, total_runs: 50 },
  ]);
  const result = await usageByTool(db, scope, { days: 7, limit: 3, now: Date.UTC(2026, 10, 26) });
  assert.equal(result.totalRuns, 50);
  assert.deepEqual(result.tools[0], { tool: "os_file_read", calls: 120, runs: 40, runShare: 0.8, failed: 2 });
  assert.equal(result.tools[1].runShare, 0.2);
  assert.equal(result.tools[2].failed, 0, "no failures: zero, not NaN");
  const { sql, values } = db.queries[0];
  assert.match(sql, /FROM viper_engine\.tool_calls/);
  assert.match(sql, /actor_id = \$1 AND app_id = \$2 AND tenant_key = \$3 AND created_at_ms >= \$4/, "only the caller's own tool calls");
  assert.match(sql, /FROM viper_engine\.model_calls WHERE actor_id = \$1 AND app_id = \$2 AND tenant_key = \$3 AND started_at_ms >= \$4/, "the run total is the caller's too");
  assert.match(sql, /ORDER BY count\(DISTINCT run_id\) DESC, count\(\*\) DESC LIMIT 3$/);
  assert.equal(values[3], Date.UTC(2026, 10, 26) - 7 * 86_400_000);
});

test("usageByTool without runs has no share, and uses timestamptz columns on PostgreSQL with a clamped limit", async () => {
  assert.equal((await usageByTool(fakeDb([]), scope)).totalRuns, 0);
  assert.equal((await usageByTool(fakeDb([{ tool_name: "t", calls: 1, runs: 1, failed: 0, total_runs: 0 }]), scope)).tools[0].runShare, null);
  const postgres = fakeDb([], null);
  await usageByTool(postgres, scope, { limit: 99999 });
  assert.match(postgres.queries[0].sql, /created_at >= to_timestamp\(\$4 \/ 1000\.0\)/);
  assert.match(postgres.queries[0].sql, /started_at >= to_timestamp\(\$4 \/ 1000\.0\)/);
  assert.doesNotMatch(postgres.queries[0].sql, /_at_ms/);
  assert.match(postgres.queries[0].sql, /LIMIT 100$/);
});

test("the period is clamped to 1..90 days", async () => {
  const db = fakeDb([]);
  assert.equal((await usageSummary(db, scope, { days: 0 })).days, 1);
  assert.equal((await usageSummary(db, scope, { days: 999 })).days, 90);
  assert.equal((await usageSummary(db, scope, { days: Number.NaN })).days, 7);
});
