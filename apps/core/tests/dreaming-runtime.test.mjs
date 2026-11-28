import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { engineTransactionStores, migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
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

async function runForeground(db) {
  const conversationId = parseId("conversation", "dream-foreground");
  const runId = parseId("run", "dream-active-run");
  await proTransaction(db, async tx => {
    const engine = engineTransactionStores(tx, "sqlite");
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
    const owner = privateDreamingKey({ scope, workspaceId: workspace.id });
    let now = start;
    const settings = { ...defaultDreamingSettings("personal", "UTC"), enabled: true,
      model: { provider: "ollama", model: "local-fixture" } };
    let calls = 0;
    const base = { pool: db, appId: scope.appId, workspaces, now: () => now, pollMs: 10,
      accounts: { identify: async value => value === "vps_fixture" ? account : null, byActorId: async id => id === scope.actorId ? account : null },
      operator: () => false, modelAvailable: (provider, id) => provider === "ollama" && id === "local-fixture" };
    const first = createDreamingRuntime({ ...base, runPersonal: async (_scope, _workspace, work) => {
      calls += 1;
      await work.save({ scanCursor: "page-1", modelCalls: 0, reservedTokens: 0 });
      await new Promise(resolve => { if (work.signal.aborted) resolve(); else work.signal.addEventListener("abort", resolve, { once: true }); });
      throw new Error("shutdown");
    } });
    runtime = first;
    first.register(app);
    const url = `/api/pro/dreaming/settings/${workspace.id}`;
    assert.equal((await app.inject({ method: "PUT", url, payload: settings })).statusCode, 401);
    const opted = await app.inject({ method: "PUT", url, payload: settings, headers: { authorization: "Bearer vps_fixture" } });
    assert.equal(opted.statusCode, 200, opted.body);

    const foreground = await runForeground(db);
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
  } finally {
    await runtime?.stop(); await app.close(); await db.end(); await rm(root, { recursive: true, force: true });
  }
});
