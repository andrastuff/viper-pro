// Scheduled follow-ups on a real (SQLite) database: due time, idle conversation, limits, chains, restart, isolation between users.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { engineTransactionStores, migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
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

async function conversation(db, scope, id) {
  const conversationId = parseId("conversation", id);
  await proTransaction(db, async tx => {
    const created = await engineTransactionStores(tx, "sqlite").conversations.create(scope, { id: conversationId, title: id, at: T0 });
    assert.ok(created.ok, "conversation created");
  });
  return conversationId;
}

/** A run of `conversationId` in the given status, as if the engine were executing it (the tool is called from inside such a run). */
async function run(db, scope, conversationId, status = "running") {
  const runId = parseId("run", `run-${Math.random().toString(16).slice(2)}`);
  await proTransaction(db, async tx => {
    const created = await engineTransactionStores(tx, "sqlite").runs.create(scope, { id: runId, conversationId, at: T0,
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

test("previously queued ChatGPT plan follow-ups fail closed", async () => {
  const { db, store, cleanup } = await setup();
  try {
    const scope = scopeOf("actor-chatgpt");
    const conv = await conversation(db, scope, "conversation-chatgpt");
    const caller = await run(db, scope, conv);
    const created = await store.create(scope, { prompt: "continue later" });
    await db.query("UPDATE viper_pro.followups SET provider=$2, model=$3 WHERE id=$1", [created.id, "chatgpt", "model"]);
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [caller]);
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
