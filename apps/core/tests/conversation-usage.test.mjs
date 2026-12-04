import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { migrateDatabase, openSqliteDatabase } from "viper-engine";
import { registerUsageRoutes } from "../src/usage/conversation-usage.ts";

async function addRun(db, { id, conversation, status = "completed", created, parent = null, root = null, depth = 0 }) {
  await db.query(`INSERT INTO viper_engine.runs
    (id, actor_id, app_id, tenant_key, conversation_id, status, created_at_ms, updated_at_ms, parent_run_id, root_run_id, depth, spawn_key)
    VALUES ($1,'alice','viper','tenant',$2,$3,$4,$4,$5,$6,$7,$8)`,
  [id, conversation, status, created, parent, root, depth, parent ? `spawn-${id}` : null]);
  await db.query(`INSERT INTO viper_engine.run_steps (run_id, step_index, id, actor_id, app_id, tenant_key, started_at_ms)
    VALUES ($1,1,$2,'alice','viper','tenant',$3)`, [id, `step-${id}`, created]);
}

function addCall(db, {
  run, attempt = 1, finished = null, source = "provider", outcome = "succeeded",
  input = null, output = null, total = null, cacheRead = null, cacheWrite = null,
}) {
  return db.query(`INSERT INTO viper_engine.model_calls
    (id, run_id, step_id, actor_id, app_id, tenant_key, attempt, provider, model,
     usage_source, outcome, input_tokens, output_tokens, total_tokens, cache_read_tokens, cache_write_tokens, started_at_ms, ended_at_ms)
    VALUES ($1,$2,$3,'alice','viper','tenant',$4,'fixture','test-model',$5,$6,$7,$8,$9,$10,$11,30,$12)`,
  [`call-${run}-${attempt}`, run, `step-${run}`, attempt, source, outcome, input, output, total, cacheRead, cacheWrite, finished]);
}

function addCheckpoint(db, run, state) {
  return db.query(`INSERT INTO viper_engine.runtime_checkpoints
    (run_id, actor_id, app_id, tenant_key, revision, state)
    VALUES ($1,'alice','viper','tenant',1,$2)`, [run, JSON.stringify(state)]);
}

test("usage totals include scoped sub-agents once and select the active or latest run", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "viper-conversation-usage-"));
  const db = await openSqliteDatabase({ engine: path.join(dir, "engine.db"), pro: path.join(dir, "pro.db") });
  const app = Fastify();
  t.after(async () => { await app.close(); await db.end(); await rm(dir, { recursive: true, force: true }); });
  registerUsageRoutes(app, db, async token => {
    if (token === "alice-other-tenant") return { actorId: "alice", appId: "viper", tenantId: "other" };
    return ["alice", "bob"].includes(token) ? { actorId: token, appId: "viper", tenantId: "tenant" } : undefined;
  });
  const get = (conversation = "chat", token = "alice") => app.inject({ url: `/api/pro/conversations/${conversation}/token-usage`,
    headers: token ? { authorization: `Bearer ${token}` } : {} });

  await migrateDatabase(db);
  for (const id of ["chat", "agent-chat", "other", "empty"]) {
    await db.query(`INSERT INTO viper_engine.conversations (id, actor_id, app_id, tenant_key, created_at_ms, updated_at_ms)
      VALUES ($1,'alice','viper','tenant',1,1)`, [id]);
  }
  await addRun(db, { id: "active", conversation: "chat", status: "waiting_for_agents", created: 3 });
  await addRun(db, { id: "newest", conversation: "chat", created: 4 });
  await addRun(db, { id: "child", conversation: "agent-chat", created: 5, parent: "active", root: "active", depth: 1 });
  await addRun(db, { id: "grandchild", conversation: "agent-chat", created: 6, parent: "child", root: "active", depth: 2 });
  await addRun(db, { id: "unrelated", conversation: "other", created: 7 });
  await addCheckpoint(db, "active", {
    contextBudget: { windowTokens: 1000000, compactAtTokens: 102000 },
    contextCheckpoint: { intraTurn: [["m1", "header"], ["m2", "summary"]], report: { inputMessages: 40, selectedMessages: 16, omittedMessages: 24 } },
  });
  await addCall(db, { run: "active", finished: 31, input: 100, output: 5, total: 105, cacheRead: 80, cacheWrite: 15 });
  await addCall(db, { run: "active", attempt: 2, finished: 33, input: 104, output: 6, total: 110, cacheRead: 100, cacheWrite: 4 });
  await addCall(db, { run: "active", attempt: 3, source: "unavailable", outcome: "pending" });
  await addCall(db, { run: "child", finished: 34, input: 20, output: 5 });
  await addCall(db, { run: "grandchild", finished: 35, source: "estimate", total: 500, cacheRead: 500 });
  await addCall(db, { run: "newest", finished: 36, input: 200, output: 10, total: 210, cacheRead: 150 });
  await addCall(db, { run: "unrelated", finished: 37, total: 1000 });

  const response = await get();
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers["cache-control"], "private, no-store");
  assert.deepEqual(response.json(), {
    conversation: {
      tokens: 450, calls: 5, reportedCalls: 4,
      inputTokens: 424, outputTokens: 26, cacheReadTokens: 330, cacheWriteTokens: 19, cacheInputTokens: 404,
    },
    run: {
      id: "active", active: true, tokens: 240, calls: 4, reportedCalls: 3,
      inputTokens: 224, outputTokens: 16, cacheReadTokens: 180, cacheWriteTokens: 19, cacheInputTokens: 204,
      lastInput: { model: "test-model", tokens: 104, cacheReadTokens: 100, cacheWriteTokens: 4 },
      context: { windowTokens: 1000000, compactAtTokens: 102000, inputMessages: 40, selectedMessages: 16, omittedMessages: 24, intraTurnCount: 2 },
    },
  });
  await db.query("UPDATE viper_engine.runs SET status = 'completed' WHERE id = 'active'");
  assert.deepEqual((await get()).json().run, {
    id: "newest", active: false, tokens: 210, calls: 1, reportedCalls: 1,
    inputTokens: 200, outputTokens: 10, cacheReadTokens: 150, cacheWriteTokens: null, cacheInputTokens: 200,
    lastInput: { model: "test-model", tokens: 200, cacheReadTokens: 150, cacheWriteTokens: null },
    context: null,
  });
  assert.deepEqual((await get("empty")).json(), {
    conversation: { tokens: null, calls: 0, reportedCalls: 0, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, cacheInputTokens: null },
    run: null,
  });
  assert.equal((await get("chat", "bob")).statusCode, 404);
  assert.equal((await get("chat", "alice-other-tenant")).statusCode, 404);
  assert.equal((await get("chat", "")).statusCode, 401);
  await db.query("UPDATE viper_engine.conversations SET deleted_at_ms = 40 WHERE id = 'chat'");
  assert.equal((await get()).statusCode, 404);
});
