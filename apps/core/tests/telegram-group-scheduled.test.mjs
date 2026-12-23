// 2026-12-24: a scheduled run held a group's conversation unseen: its approvals expired, /stop missed it and messages were refused.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { EngineClientFailure, engineTransactionStores, migrateDatabase, parseId, parseMessage, scopeFromAuthenticatedIdentity } from "viper-engine";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";
import { MAX_QUEUED } from "../src/channels/telegram/queue.ts";
import { discoverTelegramRun } from "../src/channels/telegram/run-discovery.ts";
import { FollowupStore } from "../src/followups/store.ts";
import { openProDatabase, proTransaction } from "../src/runtime/database.ts";
import { upgradeSchema } from "../src/runtime/schema-upgrade.ts";

const owner = 100, mate = 200, group = -500, BOT = "viper_bot";
const settled = ["completed", "cancelled"];
let updates = 1000;
const update = (text, { chat = group, from = owner, id = ++updates } = {}) => ({ update_id: id, message: { message_id: id, text, from: { id: from, username: `u${from}` },
  chat: chat === group ? { id: group, type: "supergroup" } : { id: chat, type: "private" },
  ...(chat === group && !text.startsWith("/") ? { reply_to_message: { message_id: 1, chat: { id: group }, from: { id: 999 }, text: "" } } : {}) } });
const press = (card, data, from) => ({ update_id: ++updates, callback_query: { id: `cb-${updates}`, from: { id: from }, data,
  message: { message_id: card.message_id, chat: { id: group, type: "supergroup" } } } });

async function until(check, what = "expected state") {
  for (let i = 0; i < 300; i++) { if (check()) return; await delay(10); }
  assert.fail(`not reached: ${what}`);
}

/** Engine double: one active run per conversation, idempotent starts, runs discoverable in order. */
function fixture({ groups = { [group]: { registeredAt: 1, registeredBy: owner, followsSchedules: true } }, chat = { conversationId: "conv", runCursor: 0 }, adoptPollMs = 5 } = {}) {
  let state = { offset: 0, paused: false, chats: { [group]: { ...chat }, [owner]: { conversationId: "dm", runCursor: 0 } }, groups };
  const runs = [], sent = [], answers = [], decisions = [], cancels = [], started = [];
  const f = { runs, sent, answers, decisions, cancels, started, startError: undefined, state: () => state, chat: () => state.chats[group] };
  f.add = (runId, { scheduled = false, conversation = "conv", status = "running", ...rest } = {}) => {
    const run = { runId, scheduled, conversation, status, position: runs.length + 1, ...rest };
    runs.push(run); return run;
  };
  const find = id => runs.find(run => run.runId === id);
  const api = { updates: async () => [], me: async () => ({ id: 999, username: BOT, can_read_all_group_messages: true }),
    send: async (id, text, buttons) => { sent.push({ id, text, buttons, message_id: sent.length + 1 }); return { message_id: sent.length }; },
    edit: async () => {}, remove: async () => {}, typing: async () => {}, answer: async (_id, text) => { answers.push(text); } };
  const client = {
    createConversation: async () => ({ conversationId: "conv" }),
    startRun: async (conversation, body, key) => {
      const existing = runs.find(run => run.key === key);
      if (existing) return { runId: existing.runId };
      if (f.startError) throw f.startError;
      if (runs.some(run => run.conversation === conversation && !settled.includes(run.status))) throw new EngineClientFailure("INVALID_STATE", { status: 409 });
      started.push(body.input.content[0].text);
      return { runId: f.add(`own-${started.length}`, { conversation, key }).runId };
    },
    run: async id => { const run = find(id); return { runId: id, conversationId: run.conversation, revision: 1, status: run.status, pendingApprovals: run.approvals ?? [],
      ...(run.status === "completed" ? { finalMessage: { role: "assistant", content: [{ type: "text", text: `hasil ${id}` }] } } : {}) }; },
    discoverRun: async (conversation, after) => {
      const list = runs.filter(run => run.conversation === conversation && run.position > (after ?? 0));
      const next = after === undefined ? list.at(-1) : list[0];
      if (!next) return after === undefined ? { position: 0 } : null;
      return after === undefined && settled.includes(next.status) ? { position: next.position } : { position: next.position, runId: next.runId, scheduled: next.scheduled };
    },
    decideApproval: async (id, body) => { decisions.push({ id, body }); const run = runs.find(r => r.approvals); delete run.approvals; run.status = "completed"; },
    cancel: async id => { const run = find(id); if (settled.includes(run.status)) return { status: run.status }; cancels.push(id); run.status = "cancelled"; return { status: "cancelled" }; },
    async *events() {},
  };
  f.open = () => new TelegramGateway({ api, client, allowedChats: new Set([owner]), allowedUsers: new Set([owner, mate]), maxAutoContinue: 0, log: () => {}, adoptPollMs,
    store: { load: async () => structuredClone(state), save: async value => { state = structuredClone(value); } },
    readApprovalMode: async () => "ask", writeApprovalMode: async () => {},
    follow: { pollMs: 4, timeoutMs: 1000 }, activity: { typingDelayMs: 1, typingIntervalMs: 8, statusDelayMs: 5000, statusUpdateMs: 5000 } }).init();
  f.texts = (id = group) => sent.filter(item => item.id === id).map(item => item.text);
  return f;
}
const count = (list, pattern) => list.filter(text => pattern.test(text)).length;

test("a scheduled run's result is shown in the group once, also after a restart; runs from Web stay out", async t => {
  const f = fixture(); let gateway = await f.open(); t.after(() => gateway.close());
  f.add("web", { status: "completed" }); f.add("jadwal", { scheduled: true, status: "completed" });
  await until(() => count(f.texts(), /hasil jadwal/) === 1 && !f.chat().activeRunId, "scheduled result");
  await gateway.close(); gateway = await f.open(); await delay(60);
  assert.equal(count(f.texts(), /hasil jadwal/), 1);
  assert.equal(count(f.texts(), /hasil web/), 0);
  assert.deepEqual(f.texts(owner), [], "nothing leaks into the private chat");
});

test("delivery receipts of ordinary group runs do not pile up", async t => {
  const f = fixture(), gateway = await f.open(); t.after(() => gateway.close());
  for (const text of ["satu", "dua", "tiga"]) {
    await gateway.handle(update(text)); f.runs.at(-1).status = "completed";
    await until(() => !f.chat().activeRunId, text);
  }
  await until(() => f.chat().runCursor === 3 && !f.chat().deliveredRunIds?.length, "receipts cleared");
  assert.equal(count(f.texts(), /hasil own/), 3);
});

test("a group registered before this change never gets old scheduled answers", async t => {
  const f = fixture({ groups: { [group]: { registeredAt: 1, registeredBy: owner } }, chat: { conversationId: "conv", runCursor: 0, deliveredRunIds: ["lama-2"] } });
  f.add("lama", { scheduled: true, status: "completed" }); f.add("lama-2", { status: "completed" });
  const gateway = await f.open(); t.after(() => gateway.close());
  await until(() => f.chat().runCursor === 2, "bookmark");
  await delay(40);
  assert.deepEqual(f.texts(), []);
  f.add("baru", { scheduled: true, status: "completed" });
  await until(() => count(f.texts(), /hasil baru/) === 1, "new scheduled result");
});

test("a scheduled run's approval card appears in the group and only the owner can decide it", async t => {
  const f = fixture(), gateway = await f.open(); t.after(() => gateway.close());
  f.add("jadwal", { scheduled: true, status: "waiting_for_approval", approvals: [{ approvalId: "a-1", revision: 2, status: "pending", expiresAt: Date.now() + 60_000, arguments: { command: "uptime" },
    proposal: { runId: "jadwal", toolCallId: "a-1", tool: { name: "os_shell_exec" }, argumentsDigest: "x" } }] });
  const withButtons = () => f.sent.find(item => item.id === group && item.buttons?.flat().some(button => !button.callback_data.startsWith("stop")));
  await until(() => withButtons(), "approval card");
  const card = withButtons(), data = card.buttons.flat()[0].callback_data;
  await gateway.handle(press(card, data, mate));
  assert.match(f.answers.at(-1), /Hanya pemilik/);
  assert.equal(f.decisions.length, 0);
  await gateway.handle(press(card, data, owner));
  await until(() => f.decisions.length === 1 && count(f.texts(), /hasil jadwal/) === 1, "decided by the owner");
});

test("/stop in the group cancels a scheduled run, even one behind older runs that was not picked up yet", async t => {
  const f = fixture({ adoptPollMs: 60_000 }), gateway = await f.open(); t.after(() => gateway.close());
  await delay(20); // the first tick found nothing, the next one is a minute away
  f.add("web-1", { status: "completed" }); f.add("web-2", { status: "completed" }); f.add("jadwal", { scheduled: true });
  await gateway.handle(update("/stop"));
  assert.deepEqual(f.cancels, ["jadwal"]);
  assert.match(f.texts().at(-1), /Pekerjaan di grup ini dihentikan/);
  assert.equal(f.state().paused, false);
  await gateway.handle(update("/stop"));
  assert.match(f.texts().at(-1), /Tidak ada pekerjaan yang berjalan/);
});

test("/stop does not touch a run the owner started in Web", async t => {
  const f = fixture(), gateway = await f.open(); t.after(() => gateway.close());
  f.add("web");
  await gateway.handle(update("/stop"));
  assert.deepEqual(f.cancels, []);
});

test("messages that arrive while Viper works wait and run in order, once each", async t => {
  const f = fixture(), gateway = await f.open(); t.after(() => gateway.close());
  f.add("jadwal", { scheduled: true });
  const first = update("pertama"), second = update("kedua", { from: mate });
  await gateway.handle(first); await gateway.handle(second); await gateway.handle(first); await gateway.handle(second);
  assert.equal(count(f.texts(), /masuk antrean/), 2);
  assert.equal(f.started.length, 0);
  f.runs[0].status = "completed";
  for (const n of [1, 2]) {
    await until(() => { void gateway.poll(0); return f.started.length === n; }, `start ${n}`);
    await delay(30);
    assert.equal(f.started.length, n, "one at a time");
    f.runs.at(-1).status = "completed";
  }
  await until(() => count(f.texts(), /hasil own-2/) === 1, "last result");
  assert.match(f.started[0], /pertama/); assert.match(f.started[1], /kedua/);
  assert.equal(f.chat().queue, undefined);
});

test("the private chat queues too, and a run from Web that the bot does not follow is waited for", async t => {
  const f = fixture({ adoptPollMs: 0 }), gateway = await f.open(); t.after(() => gateway.close());
  const web = f.add("web", { conversation: "dm" });
  await gateway.handle(update("halo", { chat: owner }));
  assert.match(f.texts(owner).at(-1), /masuk antrean ke-1/);
  web.status = "completed";
  await until(() => { void gateway.poll(0); return f.started.length === 1; }, "start after Web");
});

test("the queue survives a restart, is limited, and /stop empties it", async t => {
  const f = fixture(); let gateway = await f.open(); t.after(() => gateway.close());
  f.add("jadwal", { scheduled: true });
  for (let i = 0; i <= MAX_QUEUED; i++) await gateway.handle(update(`pesan ${i}`));
  assert.match(f.texts().at(-1), /Antrean penuh/);
  await gateway.close(); gateway = await f.open();
  assert.equal(f.chat().queue.length, MAX_QUEUED);
  await gateway.handle(update("/stop"));
  assert.match(f.texts().at(-1), new RegExp(`dihentikan.*${MAX_QUEUED} pesan antrean dibuang`));
  await gateway.poll(0); await delay(60);
  assert.equal(f.started.length, 0); assert.equal(f.chat().queue, undefined);
});

test("/stop in the private chat empties every queue and pauses", async t => {
  const f = fixture(), gateway = await f.open(); t.after(() => gateway.close());
  f.add("jadwal", { scheduled: true });
  await gateway.handle(update("nanti"));
  await gateway.handle(update("/stop", { chat: owner }));
  assert.match(f.texts(owner).at(-1), /1 pesan antrean dibuang/);
  await gateway.handle(update("/resume", { chat: owner })); await delay(60);
  assert.equal(f.started.length, 0);
});

test("a queued message the core refuses for good is dropped with a notice instead of blocking the rest", async t => {
  const f = fixture(), gateway = await f.open(); t.after(() => gateway.close());
  const run = f.add("jadwal", { scheduled: true });
  await gateway.handle(update("terlalu besar"));
  f.startError = new EngineClientFailure("PAYLOAD_TOO_LARGE", { status: 413 });
  run.status = "completed";
  await until(() => { void gateway.poll(0); return count(f.texts(), /dibuang: ".*terlalu besar/) === 1; }, "drop notice");
  assert.equal(f.chat().queue, undefined);
});

test("discovery marks exactly the runs a follow-up started (real SQLite schema)", async t => {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "tg-scheduled-")), at = Date.parse("2026-12-24T00:00:00Z"), clock = { now: at };
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  t.after(async () => { await db.end(); await rm(root, { recursive: true, force: true }); });
  await migrateDatabase(db); await upgradeSchema(db, true);
  const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "actor-a"), appId: parseId("app", "viper-pro") });
  const conversationId = parseId("conversation", "conversation-a"), runId = parseId("run", "run-user");
  await proTransaction(db, async tx => {
    const engine = engineTransactionStores(tx, "sqlite");
    assert.ok((await engine.conversations.create(scope, { id: conversationId, title: "a", at })).ok);
    assert.ok((await engine.runs.create(scope, { id: runId, conversationId, at, events: [{ eventId: parseId("run_event", "run_event-a"), type: "run.queued", occurredAt: at, payload: {} }] })).ok);
    const locked = await engine.control.lockConversation(scope, conversationId);
    assert.ok((await engine.messages.append(scope, conversationId, { expectedRevision: locked.value.revision, at, runId,
      messages: [parseMessage({ id: "message-a", role: "user", content: [{ type: "text", text: "halo" }] })] })).ok);
  });
  await db.query("UPDATE viper_engine.runs SET status='running' WHERE id=$1", [runId]);
  const store = new FollowupStore(db, () => clock.now, () => {});
  t.after(() => store.stop());
  await store.create(scope, { prompt: "cek", delayMinutes: 1, conversationId });
  await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [runId]);
  clock.now += 120_000;
  assert.equal(await store.enqueueDue(), 1);
  const own = await discoverTelegramRun(db, scope, conversationId, 0);
  assert.deepEqual([own.runId, own.scheduled], [runId, false]);
  const next = await discoverTelegramRun(db, scope, conversationId, own.position);
  assert.equal(next.scheduled, true); assert.notEqual(next.runId, runId);
});
