// Scheduled follow-ups on a real (SQLite) database: due time, idle conversation, limits, chains, restart, isolation between users.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import pg from "pg";
import { createDatabasePool, engineTransactionStores, migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { openProDatabase, proTransaction } from "../src/runtime/database.ts";
import { upgradeSchema } from "../src/runtime/schema-upgrade.ts";
import { FollowupStore, MAX_CHAIN, MAX_PENDING, followupMessageText, resolveDueAt } from "../src/followups/store.ts";

const T0 = Date.parse("2026-11-27T10:00:00.000Z");
const scopeOf = actor => scopeFromAuthenticatedIdentity({ actorId: parseId("actor", actor), appId: parseId("app", "viper-pro") });

async function setup() {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "followups-"));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  await migrateDatabase(db); await upgradeSchema(db, true);
  const clock = { now: T0 };
  const events = [];
  const store = new FollowupStore(db, () => clock.now, event => events.push(event));
  const cleanup = async () => { await store.stop(); await db.end(); await rm(root, { recursive: true, force: true }); };
  return { db, clock, store, events, cleanup };
}

async function conversation(db, scope, id, dialect = "sqlite") {
  const conversationId = parseId("conversation", id);
  await proTransaction(db, async tx => {
    const created = await engineTransactionStores(tx, dialect).conversations.create(scope, { id: conversationId, title: id, at: T0 });
    assert.ok(created.ok, "conversation created");
  });
  return conversationId;
}

/** A run of `conversationId` in the given status, as if the engine were executing it (the tool is called from inside such a run). */
async function run(db, scope, conversationId, status = "running", dialect = "sqlite") {
  const runId = parseId("run", `run-${Math.random().toString(16).slice(2)}`);
  await proTransaction(db, async tx => {
    const created = await engineTransactionStores(tx, dialect).runs.create(scope, { id: runId, conversationId, at: T0,
      events: [{ eventId: parseId("run_event", `run_event-${Math.random().toString(16).slice(2)}`), type: "run.queued", occurredAt: T0, payload: {} }] });
    assert.ok(created.ok, "run created");
  });
  if (status !== "queued") await db.query("UPDATE viper_engine.runs SET status=$2 WHERE id=$1", [runId, status]);
  return runId;
}

const runsOf = async (db, conversationId) => (await db.query("SELECT id, status FROM viper_engine.runs WHERE conversation_id=$1", [conversationId])).rows;
const promptOf = async (db, runId) => {
  const rows = (await db.query("SELECT content FROM viper_engine.messages WHERE run_id=$1 AND role='user'", [runId])).rows;
  const raw = rows[0]?.content; const blocks = typeof raw === "string" ? JSON.parse(raw) : raw;
  return blocks?.[0]?.text ?? "";
};

test("approved recurring reminders coalesce downtime and remain owner-scoped across scheduler restarts", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-schedule"), other = scopeOf("actor-other");
    const conv = await conversation(db, scope, "conversation-schedule");
    const caller = await run(db, scope, conv);
    const input = { kind: "recurring", cron: "*/1 * * * *", timezone: "Asia/Jakarta", prompt: "Ringkas status." };
    const created = await store.createSchedule(scope, input);
    assert.equal(created.nextRunAt, "2026-11-27T10:01:00.000Z");
    assert.equal((await store.createSchedule(scope, input)).id, created.id);
    await assert.rejects(store.schedules.change(other, created.id, "cancel"), { code: "not_found" });
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    clock.now += 10 * 60_000;
    const restarted = new FollowupStore(db, () => clock.now);
    assert.equal((await Promise.all([store.enqueueDue(), restarted.enqueueDue()])).reduce((a, b) => a + b), 1);
    const [occurrence] = await restarted.list(scope);
    assert.match(await promptOf(db, occurrence.runId), /Ringkas status/);
    const [listed] = await restarted.schedules.list(scope, 10);
    assert.equal(listed.nextRunAt, "2026-11-27T10:11:00.000Z");
    assert.equal(listed.lastStatus, "queued");
    const { rows: [budget] } = await db.query("SELECT payload ->> 'tokenBudget' AS n FROM viper_engine.run_events WHERE run_id=$1 AND sequence=1", [occurrence.runId]);
    assert.equal(Number(budget.n), 2_500_000);
    await db.query("UPDATE viper_engine.runs SET status='running' WHERE id=$1", [occurrence.runId]);
    await assert.rejects(restarted.create(scope, { prompt: "new chain" }), { code: "chain" });
    await assert.rejects(restarted.createSchedule(scope, input), { code: "chain" });
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [occurrence.runId]);
    await restarted.schedules.change(scope, created.id, "pause");
    clock.now += 10 * 60_000;
    assert.equal(await restarted.enqueueDue(), 0);
    const resumed = await restarted.schedules.change(scope, created.id, "resume");
    assert.equal(resumed.nextRunAt, "2026-11-27T10:21:00.000Z");
    await restarted.schedules.setEnabled(scope, false);
    clock.now += 60_000;
    assert.equal(await restarted.enqueueDue(), 0);
    await restarted.schedules.setEnabled(scope, true);
    assert.equal(await restarted.enqueueDue(), 1);
    assert.equal((await restarted.schedules.change(scope, created.id, "cancel")).status, "cancelled");
    assert.equal((await restarted.schedules.change(scope, created.id, "cancel")).status, "cancelled");
  } finally { await cleanup(); }
});

test("a once reminder in local time creates one run, then becomes done", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-once");
    const conv = await conversation(db, scope, "conversation-once");
    const caller = await run(db, scope, conv);
    const saved = await store.createSchedule(scope, { kind: "once", runAt: "2026-11-27T17:01", timezone: "Asia/Jakarta", prompt: "Satu pengingat." });
    assert.equal(saved.runAt, "2026-11-27T10:01:00.000Z");
    assert.equal(await store.enqueueDue(), 0);
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    clock.now += 60_000;
    assert.equal(await store.enqueueDue(), 1);
    assert.equal(await store.enqueueDue(), 0);
    const [listed] = await store.schedules.list(scope, 10, "done");
    assert.equal(listed.id, saved.id);
    assert.equal(listed.nextRunAt, null);
  } finally { await cleanup(); }
});

test("external delivery uses the approved recipient once and reports run failure", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-delivery");
    const conv = await conversation(db, scope, "conversation-delivery");
    const caller = await run(db, scope, conv);
    const sent = [];
    const input = { kind: "once", runAt: "2026-11-27T10:01Z", timezone: "UTC", prompt: "Riset berkala.", target: "email", recipient: "pilot@example.test" };
    await assert.rejects(store.createSchedule(scope, input), { code: "unavailable" });
    const delivery = {
      check: async (owner, destination) => {
        assert.equal(owner.actorId, scope.actorId);
        assert.deepEqual(destination, { target: "email", recipient: input.recipient });
      },
      send: async (owner, destination, report) => sent.push({ owner: owner.actorId, destination, report }),
    };
    store.delivery = delivery;
    const created = await store.createSchedule(scope, input);
    assert.equal(created.recipient, input.recipient);
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    clock.now += 60_000;
    assert.equal(await store.enqueueDue(), 1);
    assert.equal(sent.length, 0);
    const [occurrence] = await store.list(scope);
    assert.match(await promptOf(db, occurrence.runId), /cite the sources read/);
    await db.query("UPDATE viper_engine.runs SET status='failed' WHERE id=$1", [occurrence.runId]);
    const restarted = new FollowupStore(db, () => clock.now);
    restarted.delivery = delivery;
    await Promise.all([store.enqueueDue(), restarted.enqueueDue()]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].owner, scope.actorId);
    assert.deepEqual(sent[0].destination, { target: "email", recipient: input.recipient });
    assert.match(sent[0].report, /failed.*\n\nJadwal tidak selesai/);
    const [listed] = await restarted.schedules.list(scope, 1);
    assert.equal(listed.deliveredAt, new Date(clock.now).toISOString());
    assert.equal(listed.deliveryError, null);
  } finally { await cleanup(); }
});

test("PostgreSQL workers claim a recurring occurrence only once", { skip: !process.env.VIPER_DB_HOST }, async () => {
  const database = `viper_scheduler_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const connection = { host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT || 5432),
    user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD, ssl: false };
  const admin = new pg.Client({ ...connection, database: "postgres" });
  await admin.connect();
  let db;
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    db = createDatabasePool({ ...connection, database, maxConnections: 5 });
    await migrateDatabase(db);
    await upgradeSchema(db, true);
    const scope = scopeOf("actor-postgres-reminder");
    const conv = await conversation(db, scope, "conversation-postgres-reminder", "postgres");
    const caller = await run(db, scope, conv, "running", "postgres");
    let now = T0;
    const a = new FollowupStore(db, () => now), b = new FollowupStore(db, () => now);
    await a.createSchedule(scope, { kind: "recurring", cron: "* * * * *", timezone: "UTC", prompt: "a reminder" });
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    now += 60_000;
    const queued = await Promise.all([a.enqueueDue(), b.enqueueDue()]);
    assert.equal(queued.reduce((sum, count) => sum + count), 1);
    assert.equal((await runsOf(db, conv)).length, 2);
    assert.equal((await b.schedules.list(scope, 1))[0].lastStatus, "queued");
  } finally { await db?.end(); await admin.query(`DROP DATABASE IF EXISTS "${database}"`); await admin.end(); }
});

test("ChatGPT one-shot follow-ups retain the source model across later model switches", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-chatgpt");
    const conv = await conversation(db, scope, "conversation-chatgpt");
    const caller = await run(db, scope, conv);
    await db.query(`INSERT INTO viper_engine.run_steps (run_id,step_index,id,actor_id,app_id,tenant_key,started_at_ms)
      VALUES ($1,1,'step-model',$2,$3,'',1)`, [caller, scope.actorId, scope.appId]);
    const addModel = (id, provider, model, at) => db.query(`INSERT INTO viper_engine.model_calls
      (id,run_id,step_id,actor_id,app_id,tenant_key,attempt,provider,model,usage_source,outcome,started_at_ms)
      VALUES ($1,$2,$3,$4,$5,'',$8,$6,$7,'provider','succeeded',$8)`,
    [id, caller, 'step-model', scope.actorId, scope.appId, provider, model, at]);
    await addModel("call-chatgpt", "chatgpt", "plan-model", 30);
    const created = await store.create(scope, { prompt: "continue later" });
    const scheduled = await store.createSchedule(scope, { kind: "once", runAt: "2026-11-27T10:01Z", timezone: "UTC", prompt: "once later" });
    await assert.rejects(store.createSchedule(scope, { kind: "recurring", cron: "* * * * *", timezone: "UTC", prompt: "recurring" }), { code: "unavailable" });
    await addModel("call-switched", "openai", "other-model", 40);
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    assert.equal(await store.enqueueDue(), 1);
    const first = (await store.list(scope)).find(item => item.id === created.id);
    assert.equal(first.status, "started");
    const payload = async id => (await db.query("SELECT payload FROM viper_engine.run_events WHERE run_id=$1 AND sequence=1", [id])).rows[0].payload;
    const parsed = value => typeof value === "string" ? JSON.parse(value) : value;
    assert.deepEqual(parsed(await payload(first.runId)).queuedModel, { provider: "chatgpt", model: "plan-model" });
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [first.runId]);
    clock.now += 60_000;
    assert.equal(await store.enqueueDue(), 1);
    const occurrence = (await store.list(scope)).find(item => item.id !== created.id);
    assert.deepEqual(parsed(await payload(occurrence.runId)).queuedModel, { provider: "chatgpt", model: "plan-model" });
    assert.equal((await store.schedules.list(scope, 10)).find(item => item.id === scheduled.id).status, "done");
    assert.equal(await store.enqueueDue(), 0);
  } finally { await cleanup(); }
});

test("previously stored ChatGPT recurring occurrences still fail closed", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-chatgpt-recurring");
    const conv = await conversation(db, scope, "conversation-chatgpt-recurring");
    const caller = await run(db, scope, conv);
    const schedule = await store.createSchedule(scope, { kind: "recurring", cron: "* * * * *", timezone: "UTC", prompt: "recurring" });
    await db.query("UPDATE viper_pro.schedules SET provider='chatgpt', model='plan-model' WHERE id=$1", [schedule.id]);
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    clock.now += 60_000;
    assert.equal(await store.enqueueDue(), 0);
    assert.equal((await store.list(scope))[0].status, "failed");
    assert.equal((await runsOf(db, conv)).length, 1);
  } finally { await cleanup(); }
});

test("due time: delay, absolute time, and invalid input", () => {
  assert.equal(resolveDueAt({ delayMinutes: 2 }, T0), T0 + 120_000);
  assert.equal(resolveDueAt({}, T0), T0, "no delay = as soon as the conversation is idle");
  assert.equal(resolveDueAt({ at: "2026-11-27T11:00:00Z" }, T0), T0 + 3_600_000);
  assert.equal(resolveDueAt({ at: "2026-11-27T09:00:00Z" }, T0), T0, "a time in the past means now");
  assert.throws(() => resolveDueAt({ at: "tomorrow" }, T0), /ISO 8601/);
  assert.throws(() => resolveDueAt({ delayMinutes: -1 }, T0), /delayMinutes/);
  assert.throws(() => resolveDueAt({ delayMinutes: 1, at: "2026-11-27T11:00:00Z" }, T0), /either/);
  assert.throws(() => resolveDueAt({ at: "2026-12-30T00:00:00Z" }, T0), /7 days/);
});

test("a follow-up created inside a run waits for that run to end and for its due time, then starts a marked run in the same conversation", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-a");
    const conv = await conversation(db, scope, "conversation-a");
    const caller = await run(db, scope, conv, "running");
    const created = await store.create(scope, { prompt: "Ukur cache run terakhir dengan viper_usage.", delayMinutes: 2 });
    assert.equal(created.conversationId, conv, "found from the caller's active run, no id needed");
    assert.equal(created.chainDepth, 1);
    assert.equal(created.status, "pending");

    clock.now = T0 + 3 * 60_000;
    assert.equal(await store.enqueueDue(), 0, "due, but the calling run is still active: wait");
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    clock.now = T0 + 60_000;
    assert.equal(await store.enqueueDue(), 0, "idle, but not due yet");
    clock.now = T0 + 2 * 60_000;
    assert.equal(await store.enqueueDue(), 1);
    assert.equal(await store.enqueueDue(), 0, "queued exactly once");

    const [listed] = await store.list(scope);
    assert.equal(listed.status, "started");
    const runs = await runsOf(db, conv);
    const started = runs.find(row => row.id === listed.runId);
    assert.equal(started?.status, "queued", "an ordinary engine run, picked up by the worker");
    const text = await promptOf(db, listed.runId);
    assert.match(text, /^\[Lanjutan terjadwal/);
    assert.match(text, /BUKAN pesan pengguna/);
    assert.match(text, /Ukur cache run terakhir/);
  } finally { await cleanup(); }
});

test("survives a restart: a new store instance on the same database queues what the old one stored", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-r");
    const conv = await conversation(db, scope, "conversation-r");
    const caller = await run(db, scope, conv);
    await store.create(scope, { prompt: "lanjut setelah restart", delayMinutes: 1 });
    await store.stop();
    await db.query("UPDATE viper_engine.runs SET status='cancelled' WHERE id=$1", [caller]); // the restart killed the run
    const restarted = new FollowupStore(db, () => clock.now, () => undefined);
    clock.now = T0 + 61_000;
    assert.equal(await restarted.enqueueDue(), 1);
    assert.equal((await restarted.list(scope))[0].status, "started");
  } finally { await cleanup(); }
});

test("chains stop at MAX_CHAIN; a run started by a human starts a fresh chain", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-c");
    const conv = await conversation(db, scope, "conversation-c");
    let caller = await run(db, scope, conv);
    for (let depth = 1; depth <= MAX_CHAIN; depth++) {
      const created = await store.create(scope, { prompt: `step ${depth}` });
      assert.equal(created.chainDepth, depth);
      await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
      assert.equal(await store.enqueueDue(), 1);
      caller = (await store.list(scope)).find(item => item.id === created.id).runId;
      await db.query("UPDATE viper_engine.runs SET status='running' WHERE id=$1", [caller]); // the worker picked it up
    }
    await assert.rejects(store.create(scope, { prompt: "one more" }), error => error.code === "chain");
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    await run(db, scope, conv); // the user writes again
    assert.equal((await store.create(scope, { prompt: "fresh" })).chainDepth, 1);
    clock.now += 1;
  } finally { await cleanup(); }
});

test("limits, cancel, other users and ambiguity", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const alice = scopeOf("actor-alice"), bob = scopeOf("actor-bob");
    const conv = await conversation(db, alice, "conversation-alice");
    await run(db, alice, conv);
    await assert.rejects(store.create(bob, { prompt: "x" }), error => error.code === "ambiguous", "bob has no active run");
    await assert.rejects(store.create(bob, { prompt: "x", conversationId: conv }), error => error.code === "not_found", "bob cannot target alice's conversation");

    const made = [];
    for (let index = 0; index < MAX_PENDING; index++) made.push(await store.create(alice, { prompt: `p${index}`, delayMinutes: 60 }));
    await assert.rejects(store.create(alice, { prompt: "too many", delayMinutes: 60 }), error => error.code === "limit");
    assert.equal((await store.cancel(alice, made[0].id)).status, "cancelled");
    await assert.rejects(store.cancel(bob, made[1].id), error => error.code === "not_found", "bob cannot cancel alice's follow-up");
    assert.equal((await store.create(alice, { prompt: "fits again", delayMinutes: 60 })).status, "pending");
    assert.equal((await store.list(bob)).length, 0);

    clock.now = T0 + 61 * 60_000;
    assert.equal(await store.enqueueDue(), 0, "alice's conversation is still busy");
    await assert.rejects(store.create(alice, { prompt: "" }), error => error.code === "invalid");

    await store.cancel(alice, made[1].id); // back under the limit for the ambiguity checks below
    const second = await conversation(db, alice, "conversation-alice-2");
    await run(db, alice, second);
    await assert.rejects(store.create(alice, { prompt: "which one?" }), error => error.code === "ambiguous", "two active conversations: must choose");
    assert.equal((await store.create(alice, { prompt: "this one", conversationId: second })).conversationId, second);
  } finally { await cleanup(); }
});

test("a deleted conversation fails the follow-up instead of retrying forever; the ticker logs and keeps going", async () => {
  const { db, clock, store, events, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-d");
    const conv = await conversation(db, scope, "conversation-d");
    const caller = await run(db, scope, conv);
    const created = await store.create(scope, { prompt: "never", delayMinutes: 1 });
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    await db.query("UPDATE viper_engine.conversations SET deleted_at_ms=$2 WHERE id=$1", [conv, T0]);
    clock.now = T0 + 61_000;
    assert.equal(await store.enqueueDue(), 0);
    const [listed] = await store.list(scope);
    assert.equal(listed.id, created.id);
    assert.equal(listed.status, "failed");
    assert.match(listed.error, /deleted/);
    assert.ok(events.some(event => event.event === "followup_failed"));
    assert.equal(await store.enqueueDue(), 0, "not retried");
  } finally { await cleanup(); }
});

test("a recurring schedule pauses itself when its conversation is deleted", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-deleted-schedule");
    const conv = await conversation(db, scope, "conversation-deleted-schedule");
    await run(db, scope, conv);
    const schedule = await store.createSchedule(scope, { kind: "recurring", cron: "* * * * *", timezone: "UTC", prompt: "stop on delete" });
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE conversation_id=$1", [conv]);
    await db.query("UPDATE viper_engine.conversations SET deleted_at_ms=$2 WHERE id=$1", [conv, T0]);
    clock.now += 60_000;
    assert.equal(await store.enqueueDue(), 0);
    const [listed] = await store.schedules.list(scope, 1);
    assert.equal(listed.id, schedule.id);
    assert.equal(listed.status, "paused");
    assert.match(listed.lastError, /deleted/);
    clock.now += 60_000;
    assert.equal(await store.enqueueDue(), 0);
    assert.equal((await store.list(scope)).length, 1);
  } finally { await cleanup(); }
});

test("the table is a regular migration: reopening and re-migrating the same SQLite database works (a restart)", async () => {
  const { db, store, cleanup } = await setup();
  try {
    await store.ensureSchema();
    await upgradeSchema(db, true); // second start on the same database must not reject the followups table as unmanaged
    const fresh = new FollowupStore(db, () => T0, () => undefined);
    assert.deepEqual(await fresh.list(scopeOf("actor-m")), []);
  } finally { await cleanup(); }
});

test("without the table (not migrated) the feature is off with a clear error, not a crash", async () => {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "followups-nomig-"));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try {
    await migrateDatabase(db);
    const events = [];
    const store = new FollowupStore(db, () => T0, event => events.push(event));
    assert.equal(await store.enqueueDue(), 0, "the ticker does nothing");
    await assert.rejects(store.list(scopeOf("actor-x")), error => error.code === "unavailable");
    assert.ok(events.some(event => event.event === "followups_unavailable"));
  } finally { await db.end(); await rm(root, { recursive: true, force: true }); }
});

test("activeForConversation lists pending and running follow-ups of one conversation for the chat UI, nothing else", async () => {
  const { db, clock, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-ui");
    const conv = await conversation(db, scope, "conversation-ui");
    const other = await conversation(db, scope, "conversation-ui-2");
    const caller = await run(db, scope, conv);
    const soon = await store.create(scope, { prompt: "soon", delayMinutes: 1 });
    const later = await store.create(scope, { prompt: "later", delayMinutes: 30 });
    const gone = await store.create(scope, { prompt: "cancel me", delayMinutes: 5 });
    await store.cancel(scope, gone.id);
    await store.create(scope, { prompt: "elsewhere", conversationId: other, delayMinutes: 1 });

    let active = await store.activeForConversation(scope, conv);
    assert.deepEqual(active.map(item => [item.prompt, item.phase]), [["soon", "pending"], ["later", "pending"]], "ordered by due time; cancelled and other chats left out");

    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
    clock.now = T0 + 61_000;
    assert.equal(await store.enqueueDue(), 2, "'soon' here and 'elsewhere' in the idle other chat");
    active = await store.activeForConversation(scope, conv);
    assert.deepEqual(active.map(item => [item.id, item.phase]), [[soon.id, "running"], [later.id, "pending"]], "its run is queued: shown as running");

    const started = active[0].runId;
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [started]);
    active = await store.activeForConversation(scope, conv);
    assert.deepEqual(active.map(item => item.prompt), ["later"], "a finished run drops out (the chat shows its messages)");
    assert.deepEqual(await store.activeForConversation(scopeOf("actor-stranger"), conv), [], "owner-scoped");
  } finally { await cleanup(); }
});

test("the scheduled message is marked as the agent's own note", () => {
  const text = followupMessageText("cek lagi", "2026-11-27T10:00:00.000Z", 2);
  assert.match(text, /rantai 2\/3/);
  assert.match(text, /BUKAN pesan pengguna/);
  assert.ok(text.endsWith("cek lagi"));
});
