import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { openSqliteDatabase, migrateDatabase } from "viper-engine";
import { registerLimitDiagnostics } from "../src/usage/limit-diagnostics.ts";

async function seed(db, run, reason, used, max, message = `note-${run}`) {
  await db.query(`INSERT INTO viper_engine.runs (id, actor_id, app_id, tenant_key, conversation_id, status, created_at_ms, updated_at_ms)
    VALUES ($1,'alice','viper','tenant','chat','partial',1,2)`, [run]);
  const position = (await db.query("SELECT count(*) AS n FROM viper_engine.messages")).rows[0].n + 1;
  await db.query(`INSERT INTO viper_engine.messages (id, actor_id, app_id, tenant_key, conversation_id, run_id, position, role, content, created_at_ms)
    VALUES ($1,'alice','viper','tenant','chat',$2,$3,'assistant','[]',2)`, [message, run, position]);
  if (used !== null) await db.query(`INSERT INTO viper_engine.runtime_checkpoints (run_id, actor_id, app_id, tenant_key, revision, state)
    VALUES ($1,'alice','viper','tenant',1,$2)`, [run, JSON.stringify({ budget: { chargedTokens: used }, limits: { maxTotalTokens: max }, contextBudget: { windowTokens: 250000 } })]);
  await db.query(`INSERT INTO viper_engine.run_events (run_id, sequence, event_id, actor_id, app_id, tenant_key, conversation_id, type, occurred_at_ms, payload)
    VALUES ($1,1,$2,'alice','viper','tenant','chat','run.partial',2,$3)`, [run, `event-${run}`, JSON.stringify({ reason, messageId: message })]);
  await db.query("UPDATE viper_engine.runs SET last_event_sequence = 1 WHERE id = $1", [run]);
}

test("pause details distinguish run budget phases, show measured usage and protect old notices by owner", async () => {
  await mkdir("artifacts", { recursive: true });
  const dir = await mkdtemp(path.resolve("artifacts", "limit-diagnostics-"));
  const db = await openSqliteDatabase({ engine: path.join(dir, "engine.db"), pro: path.join(dir, "pro.db") });
  const app = Fastify();
  registerLimitDiagnostics(app, db, async token => ["alice", "bob"].includes(token) ? { actorId: token, appId: "viper", tenantId: "tenant" } : undefined);
  const get = (run, token = "alice", conversation = "chat") => app.inject({ url: `/api/pro/conversations/${conversation}/limit-diagnostics/note-${run}`,
    headers: token ? { authorization: `Bearer ${token}` } : {} });
  try {
    await migrateDatabase(db);
    await db.query(`INSERT INTO viper_engine.conversations (id,actor_id,app_id,tenant_key,created_at_ms,updated_at_ms)
      VALUES ('chat','alice','viper','tenant',1,1)`);
    await seed(db, "preflight", "token_limit", 8500, 10000);
    await seed(db, "exceeded", "token_limit", 10001, 10000);
    await seed(db, "context", "context_input_limit", 5000, 10000);
    await seed(db, "legacy", "token_limit", null, null);
    await db.query(`INSERT INTO viper_engine.run_steps (run_id, step_index, id, actor_id, app_id, tenant_key, started_at_ms)
      VALUES ('preflight',1,'step','alice','viper','tenant',1)`);
    await db.query(`INSERT INTO viper_engine.model_calls (id, run_id, step_id, actor_id, app_id, tenant_key, attempt, provider, model,
      usage_source, outcome, input_tokens, output_tokens, total_tokens, cache_read_tokens, started_at_ms)
      VALUES ('measured','preflight','step','alice','viper','tenant',1,'fixture','fixture','provider','succeeded',7900,200,8100,6000,1),
        ('estimated','preflight','step','alice','viper','tenant',2,'fixture','fixture','estimate','succeeded',400,10,410,NULL,1)`);
    const preflight = await get("preflight");
    assert.equal(preflight.statusCode, 200, preflight.body);
    assert.equal(preflight.headers["cache-control"], "private, no-store");
    assert.deepEqual(preflight.json(), { cause: "token_preflight", usedTokens: 8500, maxTokens: 10000, contextWindow: 250000,
      inputTokens: 7900, outputTokens: 200, cachedInputTokens: 6000, measuredCalls: 1 });
    assert.equal((await get("exceeded")).json().cause, "token_budget_exceeded");
    assert.equal((await get("context")).json().cause, "context_input_limit");
    assert.equal((await get("legacy")).json().cause, "token_limit");
    assert.equal((await get("legacy")).json().inputTokens, null);
    assert.equal((await get("preflight", "bob")).statusCode, 404);
    assert.equal((await get("preflight", "alice", "wrong-chat")).statusCode, 404);
    assert.equal((await get("preflight", "")).statusCode, 401);
    await db.query("UPDATE viper_engine.conversations SET deleted_at_ms = 3 WHERE id = 'chat'");
    assert.equal((await get("preflight")).statusCode, 404);
  } finally { await app.close(); await db.end(); await rm(dir, { recursive: true, force: true }); }
});
