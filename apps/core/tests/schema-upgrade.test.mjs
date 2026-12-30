import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import pg from "pg";
import { createDatabasePool, migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { parseAppConfig } from "../src/config/env.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { upgradeSchema } from "../src/runtime/schema-upgrade.ts";
import { startPro } from "../src/runtime/start.ts";
import { assertProSchema, migrateProDatabase } from "../src/workspace/schema.ts";
import { MIGRATIONS as PRO_SQLITE } from "../src/workspace/sqlite-schema.ts";
import { ProjectMemoryStore } from "../src/memory/store.ts";
import { repeatedPythonHelpers } from "../src/learning/helpers.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";
import { PersistentAgentStore } from "../src/multi-agent/store.ts";

// An "existing user" = a database migrated by the previous release (Pro schema without project memory).
const fixtureModel = () => ({ provider: "anthropic", model: "local-fixture", gateway: {
  capabilities: { toolCalling: true, streaming: false, structuredOutput: true, contentTypes: ["text", "json"] },
  generate: async () => ({ ok: true, decision: { kind: "final", content: [{ type: "text", text: "ok" }] },
    usage: { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null } }) } });
async function scratch(prefix) {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  return mkdtemp(path.join(base, prefix));
}

test("SQLite upgrades deployed scheduler migration 11 without losing existing schedules", async () => {
  const root = await scratch("upgrade-scheduler-");
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try {
    assert.equal(PRO_SQLITE[10].checksum, "7e9efd2b1630bf604b0d98d62b7df113be6d7a0a76d5ff96dc223c58d21473af");
    await migrateDatabase(db);
    await db.migrateSeries(PRO_SQLITE.slice(0, 11), "viper_pro");
    await db.query(`INSERT INTO viper_pro.schedules
      (id,actor_id,app_id,tenant_key,conversation_id,source_run_id,kind,timezone,prompt,max_tokens_per_run,status,created_at,approved_at,request_key)
      VALUES ('reminder','actor','app','','conversation','run','once','UTC','Keep this reminder',2500000,'paused','2026-12-01','2026-12-01','key')`);
    await migrateProDatabase(db);
    await migrateProDatabase(db);
    await assertProSchema(db);
    const { rows: [schedule] } = await db.query("SELECT prompt,status,target,recipient FROM viper_pro.schedules WHERE id='reminder'");
    assert.deepEqual({ ...schedule }, { prompt: "Keep this reminder", status: "paused", target: "chat", recipient: null });
  } finally { await db.end(); await rm(root, { recursive: true, force: true }); }
});

test("SQLite install from the previous release is upgraded at start; opt-out keeps refusing", { timeout: 60000 }, async () => {
  const root = await scratch("upgrade-sqlite-");
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try {
    // Exactly what the previous release did: engine migrations + the first two Pro migrations (workspaces, accounts).
    await migrateDatabase(db); await db.migrateSeries(PRO_SQLITE.slice(0, 2), "viper_pro");
    await assert.rejects(assertProSchema(db), /not migrated/, "old database is behind");

    assert.deepEqual(await upgradeSchema(db, false), { auto: false });
    await assert.rejects(assertProSchema(db), /not migrated/, "VIPER_AUTO_MIGRATE=false changes nothing");

    const first = await upgradeSchema(db, true);
    assert.equal(first.auto, true);
    await assertProSchema(db);
    await db.query("SELECT count(*) FROM viper_pro.project_memory");
    assert.deepEqual(await upgradeSchema(db, true), { auto: true, applied: 0 }, "second start is a no-op");
  } finally { await db.end(); await rm(root, { recursive: true, force: true }); }
});

test("SQLite upgrade restores the pending index from existing inbox tasks", async () => {
  const root = await scratch("upgrade-pending-");
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try {
    await migrateDatabase(db);
    await db.migrateSeries(PRO_SQLITE.slice(0, 4), "viper_pro");
    await db.query(`INSERT INTO viper_pro.persistent_agents
      (id,actor_id,app_id,tenant_key,conversation_id,name,instructions,created_at) VALUES
      ('agent','actor','app','','conversation','Reviewer','Review carefully','2026-01-01T00:00:00.000Z')`);
    await db.query(`INSERT INTO viper_pro.agent_inbox
      (id,agent_id,actor_id,app_id,tenant_key,request_id,fingerprint,prompt,due_at,model,provider,instructions,created_at,run_id)
      VALUES ('task','agent','actor','app','','request','hash','Review','2026-01-01T00:00:00.000Z',
      'model','provider','instructions','2026-01-01T00:00:00.000Z','run')`);
    await migrateProDatabase(db);
    const indexed = await db.query("SELECT task_id FROM viper_pro.agent_pending");
    assert.deepEqual(indexed.rows.map(row => row.task_id), ["task"]);
    const plan = await db.query(`EXPLAIN QUERY PLAN SELECT task_id FROM viper_pro.agent_pending
      WHERE due_at <= $1 ORDER BY due_at,task_id LIMIT 1`, ["2026-01-02T00:00:00.000Z"]);
    assert.match(JSON.stringify(plan.rows), /agent_pending_due/, "the due queue uses the pending index");
  } finally { await db.end(); await rm(root, { recursive: true, force: true }); }
});

test("PostgreSQL upgrade supports scoped memory and persistent agent enqueue", { timeout: 60000, skip: !process.env.VIPER_DB_HOST && "needs VIPER_DB_* in .env" }, async () => {
  const name = `viper_upgrade_test_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const settings = { host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT || 5432), user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD };
  const admin = new pg.Client({ ...settings, database: "postgres" }); await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  const pool = createDatabasePool({ ...settings, database: name, ssl: false, maxConnections: 4 });
  try {
    await migrateDatabase(pool); await migrateProDatabase(pool);
    const pristine = await pool.query("SELECT version FROM viper_pro.schema_version ORDER BY version");
    await pool.query("DROP TABLE viper_pro.project_memory");
    await pool.query("DELETE FROM viper_pro.schema_version WHERE version = 4");
    await assert.rejects(assertProSchema(pool), /not migrated/);
    const result = await upgradeSchema(pool, true);
    assert.equal(result.auto, true);
    await assertProSchema(pool);
    const versions = await pool.query("SELECT version FROM viper_pro.schema_version ORDER BY version");
    assert.deepEqual(versions.rows, pristine.rows);
    const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "fixture"), appId: parseId("app", "viper-pro") });
    const workspace = await new WorkspaceStore(pool).personal(scope);
    const memory = new ProjectMemoryStore(pool, workspace.id);
    const note = await memory.save(scope, { project: "demo", kind: "lesson", title: "Review me", body: "Before review" });
    assert.equal((await memory.edit(scope, note.id, 1, "After review", null)).revision, 2);
    assert.deepEqual(await repeatedPythonHelpers(pool, scope, 30), []);
    const agents = new PersistentAgentStore(pool);
    const agent = await agents.create(scope, { name: "Reviewer", instructions: "Review text carefully." });
    const task = await agents.submit(scope, agent.id, { requestId: randomUUID(), prompt: "Review me." }, { provider: "anthropic", model: "fixture" });
    const results = await Promise.all([agents.enqueueNext(), agents.enqueueNext()]);
    assert.equal(results.filter(Boolean).length, 1, "concurrent delivery only creates one run");
    const queued = await agents.result(scope, task.id);
    assert.equal(queued.status, "queued");
    assert.ok(queued.runId);
    await agents.reconcilePending();
    assert.equal((await pool.query("SELECT count(*) AS n FROM viper_pro.agent_pending")).rows[0].n, "0");
  } finally {
    await pool.end();
    // No WITH (FORCE): it would kill pool connections that are still closing. A plain DROP waits for them.
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`); await admin.end();
  }
});

test("startPro boots an empty SQLite database without a manual db:migrate; opt-out refuses with guidance", { timeout: 60000 }, async () => {
  const root = await scratch("upgrade-start-");
  const env = { VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: root, VIPER_CURSOR_SECRET: "c".repeat(64),
    VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0", VIPER_PRO_SINGLETON_WAIT_MS: "0" };
  const configFor = extra => ({ ...parseAppConfig({ ...env, ...extra }), listen: { host: "127.0.0.1", port: 0 } });
  try {
    await assert.rejects(startPro(configFor({ VIPER_AUTO_MIGRATE: "false" }), { createModel: fixtureModel }), /not migrated|db:migrate/);
    const host = await startPro(configFor({}), { createModel: fixtureModel });
    try {
      const ready = await fetch(`${host.address}/health/ready`, { signal: AbortSignal.timeout(10000) });
      assert.equal(ready.status, 200);
    } finally { await host.close(); }
    const again = await startPro(configFor({}), { createModel: fixtureModel }); // restart: nothing pending
    await again.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});
