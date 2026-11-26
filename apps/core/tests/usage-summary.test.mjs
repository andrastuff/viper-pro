// Token usage per model, from the engine's own ledger (viper_engine.model_calls): numbers instead of guesses.
import assert from "node:assert/strict";
import test from "node:test";
import { usageSummary } from "../src/usage/summary.ts";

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

test("the period is clamped to 1..90 days", async () => {
  const db = fakeDb([]);
  assert.equal((await usageSummary(db, scope, { days: 0 })).days, 1);
  assert.equal((await usageSummary(db, scope, { days: 999 })).days, 90);
  assert.equal((await usageSummary(db, scope, { days: Number.NaN })).days, 7);
});
