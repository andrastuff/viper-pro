import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { test } from "node:test";
import pg from "pg";
import Fastify from "fastify";
import { createDatabasePool, migrateDatabase } from "viper-engine";
import { openProDatabase } from "../src/runtime/database.ts";
import { migrateProDatabase, assertProSchema } from "../src/workspace/schema.ts";
import { MIGRATIONS } from "../src/workspace/sqlite-schema.ts";
import { defaultDreamingSettings } from "../src/dreaming/contracts.ts";
import { DreamingStore } from "../src/dreaming/store.ts";
import { registerDreamingRoutes } from "../src/dreaming/routes.ts";
import { privateDreamingKey } from "../src/dreaming/access.ts";
import { tickDreaming } from "../src/dreaming/scheduler.ts";
import { foregroundActivity } from "../src/dreaming/activity.ts";

const now = Date.parse("2026-11-28T02:00:00.000Z");
const window = { key: "2026-11-28", startsAt: now, endsAt: now + 3600_000 };
const settings = { ...defaultDreamingSettings("personal", "UTC"), enabled: true, model: { provider: "ollama", model: "local" } };
const checkpoint = { scanCursor: "source:7", modelCalls: 1, reservedTokens: 200 };

function digest(lease, at) {
  return { runId: lease.id, summary: "Fixture result", candidateIds: [], finishedAt: new Date(at).toISOString(), modelCalls: 1, tokens: 120 };
}

async function verifyStore(firstDb, secondDb, reopen = async () => secondDb) {
  let at = now;
  const a = new DreamingStore(firstDb, () => at), b = new DreamingStore(secondDb, () => at);
  assert.equal(await a.settings("alice"), null, "migration does not opt anybody in");
  assert.equal((await a.saveSettings("alice", settings)).revision, 1);
  assert.equal(await b.saveSettings("alice", settings), null, "stale settings revision is rejected");
  const contestants = await Promise.all([a.claim("alice", 1, window), b.claim("alice", 1, window)]);
  assert.equal(contestants.filter(Boolean).length, 1);
  const oldLease = contestants.find(Boolean);
  assert.equal(await a.checkpoint(oldLease, checkpoint), true);
  at += 10_000;
  assert.equal(await a.heartbeat(oldLease), true);
  at += 10_000;
  assert.equal(await b.claim("alice", 1, window), null, "heartbeat extends ownership");
  at += 5_001;
  const recovered = new DreamingStore(await reopen(), () => at);
  const lease = await recovered.claim("alice", 1, window);
  assert.equal(lease.id, oldLease.id);
  assert.equal(lease.deadlineAt, oldLease.deadlineAt);
  assert.notEqual(lease.token, oldLease.token);
  assert.deepEqual(lease.checkpoint, checkpoint);
  assert.equal(await a.complete(oldLease, digest(oldLease, at)), false);
  assert.equal(await oldOwnerWrite(recovered, lease, at), false);
  assert.equal(await recovered.complete(lease, digest(lease, at)), true);
  assert.equal(await recovered.complete(lease, digest(lease, at)), false);
  assert.deepEqual(await recovered.digest("alice", lease.id), digest(lease, at));
  assert.equal((await recovered.run("alice", lease.id)).status, "completed");
  assert.equal(await recovered.run("bob", lease.id), null);
  assert.equal(await recovered.digest("bob", lease.id), null);
  assert.equal(await recovered.claim("alice", 1, window), null);

  const later = await a.claim("alice", 1, { ...window, key: "2026-11-29" });
  const firstPage = await a.runs("alice", 1);
  assert.equal(firstPage.items.length, 1);
  assert.ok(firstPage.next);
  assert.equal((await a.runs("alice", 1, firstPage.next)).items.length, 1);
  const disabled = await a.saveSettings("alice", { ...settings, revision: 1, enabled: false });
  assert.equal(disabled.revision, 2);
  assert.equal((await a.run("alice", later.id)).reason, "disabled");
  assert.equal(await recovered.heartbeat(later), false);
  assert.equal(await recovered.complete(later, digest(later, at)), false);
  assert.equal(await a.claim("alice", 2, { ...window, key: "2026-11-30" }), null);
}

async function verifyScheduler(db) {
  let at = now;
  let foregroundActive = false;
  const store = new DreamingStore(db, () => at);
  const access = { scope: { appId: "viper-pro", actorId: "fixture" }, operator: false, canReadWorkspace: true, workspaceId: "workspace" };
  const owner = privateDreamingKey(access);
  const saved = await store.saveSettings(owner, settings);
  const facts = () => Promise.resolve({ access, settings: saved,
    consent: { ...settings.model, backgroundAllowed: true, hardOutputLimit: true },
    activity: { foregroundActive, lastForegroundAt: null } });
  const base = { store, now: () => at, readFacts: facts };
  let id;
  assert.equal(await tickDreaming({ ...base, run: async work => {
    id = work.id;
    assert.equal(await work.save(checkpoint), true);
    foregroundActive = true;
    return digest(work, at);
  } }), "yielded");
  assert.equal(await store.digest(owner, id), null);
  assert.equal(await tickDreaming({ ...base, run: async () => assert.fail("foreground has priority") }), "skipped");
  foregroundActive = false;
  assert.equal(await tickDreaming({ ...base, run: async work => {
    assert.equal(work.id, id);
    assert.deepEqual(work.checkpoint, checkpoint);
    at += 90_001;
    return digest(work, at);
  } }), "yielded");
  assert.equal(await tickDreaming({ ...base, run: async () => assert.fail("slot exceeded its deadline") }), "skipped");
  assert.equal((await store.run(owner, id)).reason, "budget_exhausted");

  const nextAccess = { ...access, workspaceId: "second-workspace" };
  const nextOwner = privateDreamingKey(nextAccess);
  const nextSettings = await store.saveSettings(nextOwner, settings);
  const fresh = { ...base, readFacts: async () => ({ ...await facts(), access: nextAccess, settings: nextSettings }) };
  assert.equal(await tickDreaming({ ...fresh, run: async work => {
    id = work.id;
    return digest(work, at);
  } }), "completed");
  assert.equal((await store.digest(nextOwner, id)).summary, "Fixture result");
  assert.equal(await tickDreaming({ ...fresh, run: async () => assert.fail("digest already published") }), "skipped");
}

async function verifyRoutes(db) {
  const app = Fastify();
  const store = new DreamingStore(db, () => now);
  const workspaceId = randomUUID();
  const alice = { appId: "viper-pro", actorId: "a", tenantId: "a" };
  const access = (scope, id) => ({ scope, workspaceId: id, canReadWorkspace: id === workspaceId, operator: false });
  const settingsUrl = `/api/pro/dreaming/settings/${workspaceId}`;
  const runsUrl = `/api/pro/dreaming/runs/${workspaceId}`;
  let allow = false;
  registerDreamingRoutes(app, {
    store, timezone: "UTC",
    identify: async req => req.headers["x-fixture"] === "alice" ? alice
      : req.headers["x-fixture"] === "bob" ? { ...alice, tenantId: "b" } : null,
    access,
    consent: async () => ({ ...settings.model, backgroundAllowed: allow, hardOutputLimit: true }),
  });
  const request = (method, url, actor, payload) => app.inject({ method, url, ...(payload ? { payload } : {}),
    ...(actor ? { headers: { "x-fixture": actor } } : {}) });
  try {
    assert.equal((await request("GET", settingsUrl)).statusCode, 401);
    assert.equal((await request("GET", "/api/pro/dreaming/settings/malformed", "alice")).statusCode, 400);
    assert.equal((await request("GET", "/api/pro/operator/dreaming/settings", "alice")).statusCode, 403);
    assert.equal((await request("GET", settingsUrl, "alice")).json().settings.enabled, false);
    assert.equal((await request("PUT", settingsUrl, "alice", settings)).statusCode, 409);
    allow = true;
    assert.equal((await request("PUT", settingsUrl, "alice", settings)).json().settings.revision, 1);
    assert.equal((await request("PUT", settingsUrl, "alice", settings)).statusCode, 409);
    assert.equal((await request("GET", settingsUrl, "bob")).json().settings.enabled, false);
    const lease = await store.claim(privateDreamingKey(access(alice, workspaceId)), 1, window);
    assert.equal((await request("GET", `${runsUrl}/${lease.id}`, "bob")).statusCode, 404);
    assert.equal((await request("POST", `${runsUrl}/${lease.id}/cancel`, "bob")).statusCode, 404);
    assert.equal((await request("POST", `${runsUrl}/${lease.id}/cancel`, "alice")).statusCode, 204);
    assert.equal((await request("GET", `${runsUrl}/${lease.id}`, "alice")).json().run.status, "cancelled");
  } finally { await app.close(); }
}

function oldOwnerWrite(store, lease, at) {
  return store.complete({ ...lease, ownerKey: "bob" }, digest(lease, at));
}

test("SQLite Dreaming upgrades from the previous schema and recovers one fenced work slot after reopening", async () => {
  const base = path.resolve("artifacts");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "dreaming-"));
  const options = { driver: "sqlite", directory: path.join(root, "db") };
  const primary = await openProDatabase(options);
  let worker;
  try {
    await primary.migrateSeries(MIGRATIONS.slice(0, -1), "viper_pro");
    await assert.rejects(assertProSchema(primary), /not migrated/);
    await migrateProDatabase(primary);
    await migrateProDatabase(primary);
    await assertProSchema(primary);
    worker = await openProDatabase(options);
    await verifyStore(primary, worker, async () => {
      await worker.end();
      worker = await openProDatabase(options);
      return worker;
    });
    await verifyRoutes(primary);
    await verifyScheduler(primary);
  } finally {
    await worker?.end();
    await primary.end();
    await rm(root, { recursive: true, force: true });
  }
});

test("PostgreSQL Dreaming migration and claims preserve ownership under contention", { skip: !process.env.VIPER_DB_HOST }, async () => {
  const name = `viper_dream_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const connection = { host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT || 5432),
    user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD };
  const admin = new pg.Client({ ...connection, database: "postgres" });
  await admin.connect();
  let pool;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    pool = createDatabasePool({ ...connection, database: name, ssl: false, maxConnections: 4 });
    await migrateDatabase(pool);
    await migrateProDatabase(pool);
    await migrateProDatabase(pool);
    await assertProSchema(pool);
    assert.deepEqual(await foregroundActivity(pool, { actorId: "nobody", appId: "viper-pro" }, now),
      { foregroundActive: false, lastForegroundAt: null });
    await verifyStore(pool, pool);
    await verifyRoutes(pool);
    await verifyScheduler(pool);
  } finally {
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
    await admin.end();
  }
});
