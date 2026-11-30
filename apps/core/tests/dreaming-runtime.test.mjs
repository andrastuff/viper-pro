import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import pg from "pg";
import { createDatabasePool, engineTransactionStores, migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { openProDatabase, proTransaction } from "../src/runtime/database.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";
import { createDreamingRuntime } from "../src/dreaming/runtime.ts";
import { DreamingStore } from "../src/dreaming/store.ts";
import { privateDreamingKey } from "../src/dreaming/access.ts";
import { defaultDreamingSettings } from "../src/dreaming/contracts.ts";
import { foregroundActivity } from "../src/dreaming/activity.ts";

const start = Date.parse("2026-11-28T02:00:01.000Z");
const scope = scopeFromAuthenticatedIdentity({ appId: parseId("app", "viper-pro"), actorId: parseId("actor", "dream-user") });
const account = { actorId: scope.actorId, onboarded: true };

async function until(read) {
  for (let i = 0; i < 200; i++) {
    const value = await read();
    if (value) return value;
    await delay(5);
  }
  assert.fail("Dreaming lifecycle did not reach the expected state");
}

async function runForeground(db, dialect = "sqlite") {
  const conversationId = parseId("conversation", "dream-foreground");
  const runId = parseId("run", "dream-active-run");
  await proTransaction(db, async tx => {
    const engine = engineTransactionStores(tx, dialect);
    const conversation = await engine.conversations.create(scope, { id: conversationId, title: "foreground", at: start });
    assert.equal(conversation.ok, true);
    const run = await engine.runs.create(scope, { id: runId, conversationId, at: start,
      events: [{ eventId: parseId("run_event", "dream-start-event"), type: "run.queued", occurredAt: start, payload: {} }] });
    assert.equal(run.ok, true);
  });
  return runId;
}

test("Dreaming lifecycle schedules opt-in users, defers to chat, and resumes its slot after shutdown", async () => {
  const base = path.resolve("artifacts");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "dream-runtime-"));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  const app = Fastify();
  let runtime;
  try {
    await migrateDatabase(db);
    await migrateProDatabase(db);
    const workspaces = new WorkspaceStore(db);
    const workspace = await workspaces.personal(scope);
    const otherScope = scopeFromAuthenticatedIdentity({ appId: scope.appId, actorId: parseId("actor", "dream-other-user") });
    const otherWorkspace = await workspaces.personal(otherScope);
    const owner = privateDreamingKey({ scope, workspaceId: workspace.id });
    let now = start;
    const settings = { ...defaultDreamingSettings("personal", "UTC"), enabled: true,
      model: { provider: "ollama", model: "local-fixture" } };
    let calls = 0;
    let probeOk = false;
    const probes = [];
    const base = { pool: db, appId: scope.appId, workspaces, now: () => now, pollMs: 10,
      accounts: { identify: async value => value === "vps_fixture" ? account : value === "vps_other" ?
        { actorId: otherScope.actorId, onboarded: true } : null, byActorId: async id => id === scope.actorId ? account : null },
      operator: () => false, modelAvailable: (provider, id) => provider === "ollama" && id === "local-fixture",
      probeModel: async (probeScope, candidate) => { probes.push([probeScope.actorId, candidate.model.model]); return probeOk; } };
    const first = createDreamingRuntime({ ...base, runPersonal: async (_scope, _workspace, work) => {
      calls += 1;
      await work.save({ scanCursor: "page-1", modelCalls: 0, reservedTokens: 0 });
      await new Promise(resolve => { if (work.signal.aborted) resolve(); else work.signal.addEventListener("abort", resolve, { once: true }); });
      throw new Error("shutdown");
    } });
    runtime = first;
    first.register(app);
    const url = `/api/pro/dreaming/settings/${workspace.id}`;
    const auditUrl = "/api/pro/operator/dreaming/audit";
    assert.equal((await app.inject({ method: "GET", url: auditUrl })).statusCode, 401);
    assert.equal((await app.inject({ method: "GET", url: auditUrl, headers: { authorization: "Bearer vps_fixture" } })).statusCode, 403);
    assert.equal((await app.inject({ method: "GET", url: "/api/pro/operator/dreaming/evolution-candidates", headers: { authorization: "Bearer vps_fixture" } })).statusCode, 403);
    const workspaceUrl = "/api/pro/dreaming/workspace";
    assert.equal((await app.inject({ method: "GET", url: workspaceUrl })).statusCode, 401);
    const workspaceResponse = await app.inject({ method: "GET", url: workspaceUrl, headers: { authorization: "Bearer vps_fixture" } });
    assert.equal(workspaceResponse.statusCode, 200);
    assert.equal(workspaceResponse.json().workspaceId, workspace.id);
    assert.equal(workspaceResponse.headers["cache-control"], "private, no-store");
    const prior = await app.inject({ method: "GET", url, headers: { authorization: "Bearer vps_fixture" } });
    assert.equal(prior.json().status.reason, "disabled");
    assert.equal((await app.inject({ method: "PUT", url, payload: settings })).statusCode, 401);
    const networkChatGpt = await app.inject({ method: "PUT", url, headers: { authorization: "Bearer vps_fixture", "x-viper-remote": "1" },
      payload: { ...settings, model: { provider: "chatgpt", model: "fixture" } } });
    assert.equal(networkChatGpt.statusCode, 403);
    const failedProbe = await app.inject({ method: "PUT", url, payload: settings, headers: { authorization: "Bearer vps_fixture" } });
    assert.equal(failedProbe.statusCode, 409);
    assert.equal(failedProbe.json().error.code, "DREAMING_MODEL_PROBE_FAILED");
    assert.equal((await app.inject({ method: "GET", url, headers: { authorization: "Bearer vps_fixture" } })).json().settings.enabled, false);
    probeOk = true;
    const opted = await app.inject({ method: "PUT", url, payload: settings, headers: { authorization: "Bearer vps_fixture" } });
    assert.equal(opted.statusCode, 200, opted.body);
    assert.deepEqual(probes, [[scope.actorId, "local-fixture"], [scope.actorId, "local-fixture"]]);

    const foreground = await runForeground(db);
    const busy = await app.inject({ method: "GET", url, headers: { authorization: "Bearer vps_fixture" } });
    assert.equal(busy.json().status.reason, "foreground_active");
    const sourcesUrl = `/api/pro/dreaming/sources/${workspace.id}`;
    const headers = { authorization: "Bearer vps_fixture" };
    const selected = `${sourcesUrl}/dream-foreground`;
    assert.equal((await app.inject({ method: "PUT", url: selected })).statusCode, 401);
    assert.equal((await app.inject({ method: "PUT", url: `${sourcesUrl}/missing-chat`, headers })).statusCode, 404);
    assert.equal((await app.inject({ method: "PUT", url: selected, headers })).statusCode, 204);
    assert.deepEqual((await app.inject({ method: "GET", url: sourcesUrl, headers })).json().items, [
      { conversationId: "dream-foreground" },
    ]);
    assert.equal((await app.inject({ method: "DELETE", url: selected, headers })).statusCode, 204);
    assert.deepEqual((await app.inject({ method: "GET", url: sourcesUrl, headers })).json().items, []);
    assert.equal((await foregroundActivity(db, scope, start)).foregroundActive, true);
    const plans = [];
    const traced = { dialect: "sqlite", query: async (sql, params) => {
      const explain = await db.query("EXPLAIN QUERY PLAN " + sql, params);
      plans.push(explain.rows.map(row => row.detail).join("\n"));
      return db.query(sql, params);
    } };
    assert.deepEqual(await new DreamingStore(traced).enabledPersonal("", 8), [owner]);
    assert.match(plans[0], /dreaming_personal_enabled/);
    await foregroundActivity(traced, scope, start);
    assert.match(plans[1], /SEARCH c USING INDEX conversations_owner_recent/);
    assert.match(plans[1], /SEARCH r USING INDEX runs_conversation_recent/);
    first.start();
    await delay(40);
    assert.equal(calls, 0);
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [foreground]);
    now += 16 * 60_000;
    const store = new DreamingStore(db, () => now);
    const slot = await until(async () => (await store.runs(owner, 10)).items[0]);
    await until(() => calls === 1);
    await first.stop();
    assert.equal(await store.digest(owner, slot.id), null);

    runtime = createDreamingRuntime({ ...base, runPersonal: async (_scope, _workspace, work) => {
      assert.equal(work.id, slot.id);
      assert.equal(work.checkpoint.scanCursor, "page-1");
      return { runId: work.id, summary: "Resumed fixture", candidateIds: [], finishedAt: new Date(now).toISOString(), modelCalls: 0, tokens: 0 };
    } });
    runtime.start();
    assert.equal((await until(() => store.digest(owner, slot.id))).summary, "Resumed fixture");
    assert.equal((await store.runs(owner, 10)).items.length, 1);
    const ownRun = `/api/pro/dreaming/runs/${workspace.id}/${slot.id}`;
    const otherRun = `/api/pro/dreaming/runs/${otherWorkspace.id}/${slot.id}`;
    const ownerHeaders = { authorization: "Bearer vps_fixture" };
    const otherHeaders = { authorization: "Bearer vps_other" };
    assert.equal((await app.inject({ method: "GET", url: ownRun, headers: ownerHeaders })).json().digest.summary, "Resumed fixture");
    assert.equal((await app.inject({ method: "GET", url: ownRun, headers: otherHeaders })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url: otherRun, headers: otherHeaders })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url, headers: otherHeaders })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url, headers: ownerHeaders })).json().settings.enabled, true);
  } finally {
    await runtime?.stop(); await app.close(); await db.end(); await rm(root, { recursive: true, force: true });
  }
});

async function verifyScheduledAudit(db, dialect) {
  const app = Fastify();
  let runtime;
  try {
    await migrateDatabase(db); await migrateProDatabase(db);
    const workspaces = new WorkspaceStore(db);
    const accounts = { identify: async token => token === "vps_fixture" ? account : null,
      byActorId: async actor => actor === scope.actorId ? account : null, owner: async () => account };
    let now = start;
    runtime = createDreamingRuntime({ pool: db, appId: scope.appId, workspaces, accounts,
      operator: candidate => candidate.actorId === scope.actorId, modelAvailable: () => false, now: () => now, pollMs: 10 });
    runtime.register(app);
    const headers = { authorization: "Bearer vps_fixture" };
    const settings = { ...defaultDreamingSettings("installation_audit", "UTC"), enabled: true };
    assert.equal((await app.inject({ method: "GET", url: "/api/pro/operator/dreaming/audit", headers })).statusCode, 409);
    assert.equal((await app.inject({ method: "GET", url: "/api/pro/operator/dreaming/evolution-candidates", headers })).statusCode, 409);
    assert.equal((await app.inject({ method: "PUT", url: "/api/pro/operator/dreaming/settings", headers, payload: settings })).statusCode, 200);
    const report = await app.inject({ method: "GET", url: "/api/pro/operator/dreaming/audit", headers });
    assert.equal(report.statusCode, 200);
    assert.equal(report.json().findings.length, 5);
    assert.deepEqual((await app.inject({ method: "GET", url: "/api/pro/operator/dreaming/evolution-candidates", headers })).json().candidates, []);
    const foreground = await runForeground(db, dialect);
    runtime.start();
    const store = new DreamingStore(db, () => now);
    const ownerKey = JSON.stringify(["installation_audit", scope.appId]);
    await delay(40);
    assert.deepEqual((await store.runs(ownerKey, 10)).items, [], "foreground work prevents operator audit");
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [foreground]);
    now += 16 * 60_000;
    const slot = await until(async () => (await store.runs(ownerKey, 10)).items[0]);
    const digest = await until(() => store.digest(ownerKey, slot.id));
    assert.equal(digest.modelCalls, 0);
    assert.equal(JSON.parse(digest.summary).findings.length, 5);
    assert.equal((await store.runs(ownerKey, 10)).items.length, 1);
  } finally {
    await runtime?.stop(); await app.close();
  }
}

test("SQLite scheduled operator audit remains private and saves one bounded digest", async () => {
  const base = path.resolve("artifacts");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "dream-audit-runtime-"));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try { await verifyScheduledAudit(db, "sqlite"); }
  finally { await db.end(); await rm(root, { recursive: true, force: true }); }
});

test("PostgreSQL scheduled operator audit remains private and saves one bounded digest", { skip: !process.env.VIPER_DB_HOST }, async () => {
  const name = `viper_dream_audit_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const connection = { host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT || 5432),
    user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD };
  const admin = new pg.Client({ ...connection, database: "postgres" });
  await admin.connect();
  let db;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    db = createDatabasePool({ ...connection, database: name, ssl: false, maxConnections: 4 });
    await verifyScheduledAudit(db, "postgres");
  } finally { await db?.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}"`); await admin.end(); }
});
