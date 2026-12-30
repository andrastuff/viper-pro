import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import Fastify from "fastify";
import { migrateDatabase } from "viper-engine";
import { registerAccountRoutes } from "../src/auth/account-routes.ts";
import { AuthStore } from "../src/auth/store.ts";
import { TelegramApi, TelegramApiError } from "../src/channels/telegram/api.ts";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";
import { TELEGRAM_BASE } from "../src/channels/telegram/routes.ts";
import { parseAppConfig } from "../src/config/env.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { startPro } from "../src/runtime/start.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";

const chat = 123;
const runId = "run-1";
const modePath = "/api/pro/account/approval-mode";
const ok = { status: "completed", finalMessage: { content: [{ type: "text", text: "Laporan selesai." }] } };
const approval = (id = "a-1") => ({ approvalId: id, revision: 2, status: "pending", expiresAt: Date.now() + 60_000,
  arguments: { name: "laporan" }, proposal: { runId, toolCallId: id, tool: { name: "fixture_write" }, argumentsDigest: "fixture" } });
const waiting = (...pendingApprovals) => ({ status: "waiting_for_approval", pendingApprovals });
const update = (text, id = 1) => ({ update_id: id, message: { message_id: id, chat: { id: chat, type: "private" }, from: { id: chat }, text } });
const callback = (messageId, id = "a-1", actor = chat) => ({ update_id: 10, callback_query: {
  id: "cb", from: { id: actor }, data: `ok:${id}`, message: { message_id: messageId, chat: { id: chat, type: "private" } },
} });

async function until(check, ms = 4000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return;
    await delay(5);
  }
  assert.fail("Telegram did not reach the expected state");
}

function fixtures(initial = { status: "running" }, statusDelayMs = 12) {
  let snapshot = initial;
  let state = { offset: 0, paused: false, chats: {} };
  let mode = "ask";
  const sent = [], edits = [], removed = [], typing = [], decisions = [], answers = [], started = [];
  const api = {
    updates: async () => [],
    send: async (id, text, buttons, options) => {
      const message_id = sent.length + 1;
      sent.push({ id, text, buttons, options, message_id });
      return { message_id };
    },
    edit: async (id, messageId, text, buttons) => { edits.push({ id, messageId, text, buttons }); },
    remove: async (_id, messageId) => { removed.push(messageId); },
    typing: async id => { typing.push(id); },
    answer: async (_id, text) => { answers.push(text); },
  };
  const client = {
    createConversation: async () => ({ conversationId: "conv" }),
    startRun: async () => { started.push(runId); return { runId }; },
    run: async () => ({ runId, conversationId: "conv", revision: 1, ...snapshot }),
    decideApproval: async (id, body) => {
      decisions.push({ id, body });
      const remaining = snapshot.pendingApprovals.filter(item => item.approvalId !== id);
      snapshot = remaining.length > 0 ? waiting(...remaining) : ok;
    },
    cancel: async () => { snapshot = { status: "cancelled" }; return snapshot; },
    async *events() {},
  };
  const create = (managed = false) => new TelegramGateway({
    api, client, allowedChats: new Set([chat]), maxAutoContinue: 0, log: () => {},
    store: { load: async () => structuredClone(state), save: async value => { state = structuredClone(value); } },
    readApprovalMode: async () => mode,
    ...(managed ? { writeApprovalMode: async next => { mode = next; } } : {}),
    activity: { typingDelayMs: 1, typingIntervalMs: 8, statusDelayMs, statusUpdateMs: 12 },
    follow: { pollMs: 4, timeoutMs: 1000 },
  }).init();
  return { create, snapshot: next => { snapshot = next; }, mode: next => { mode = next; }, api, client,
    sent, edits, removed, typing, decisions, answers, started };
}

test("approval mode is account-scoped and only a browser session can change it", async (t) => {
  const settings = new Map();
  const store = {
    identify: async token => ({ vps_alice: { id: "alice", onboarded: true }, vpt_alice: { id: "alice", onboarded: true },
      vps_bob: { id: "bob", onboarded: true } })[token] ?? null,
    setting: async key => settings.get(key) ?? null,
    saveSetting: async (key, mode) => { settings.set(key, mode); },
    initializeSetting: async (key, mode) => { if (!settings.has(key)) settings.set(key, mode); },
  };
  const app = Fastify();
  t.after(() => app.close());
  registerAccountRoutes(app, { store });
  const call = (token, method = "GET", payload) => app.inject({ method, url: modePath, headers: { authorization: `Bearer ${token}` }, payload });
  assert.equal((await call("unknown")).statusCode, 401);
  assert.deepEqual((await call("vps_alice")).json(), { mode: "ask", configured: false });
  assert.equal((await call("vpt_alice", "PUT", { mode: "always_allow" })).statusCode, 403);
  assert.equal((await call("vps_alice", "PUT", { mode: "always_allow", account: "bob" })).statusCode, 400);
  assert.equal((await call("vps_alice", "PUT", { mode: "always_allow", initialize: true })).statusCode, 200);
  assert.deepEqual((await call("vpt_alice")).json(), { mode: "always_allow", configured: true });
  assert.deepEqual((await call("vps_bob")).json(), { mode: "ask", configured: false });
  await call("vps_alice", "PUT", { mode: "ask" });
  assert.deepEqual((await call("vps_alice", "PUT", { mode: "always_allow", initialize: true })).json(), { mode: "ask", configured: true });
});

test("managed Telegram upgrades a pending approval card and saves Always Allow in the account", async () => {
  const f = fixtures(waiting(approval(), approval("a-2")));
  let gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  const previous = f.sent[0];
  assert.equal(previous.buttons.flat().length, 3);
  assert.ok(previous.buttons.flat().some(button => button.text === "✅ Setujui semua (2)"));
  gateway = await f.create(true);
  await gateway.idle();
  const upgraded = f.edits.find(edit => edit.messageId === previous.message_id);
  const always = upgraded.buttons.flat().find(button => button.text.includes("Akses penuh"));
  assert.ok(always);
  const press = (id, data, actor = chat) => {
    const base = callback(id, undefined, actor);
    return { ...base, callback_query: { ...base.callback_query, data } };
  };
  await gateway.handle(press(previous.message_id, always.callback_data, chat + 1));
  assert.equal(f.decisions.length, 0);
  await gateway.handle(press(previous.message_id, always.callback_data));
  await gateway.idle();
  assert.equal(f.decisions.length, 2);
  assert.ok(f.decisions.every(item => item.body.decision === "accept"));
  await gateway.handle(update("/status", 2));
  const status = f.sent.at(-1);
  assert.match(status.text, /Mode eksekusi: Akses penuh/);
  const revert = status.buttons.flat().find(button => button.text.includes("Ketat"));
  await gateway.handle(press(status.message_id, revert.callback_data));
  await gateway.handle(update("/status", 3));
  assert.match(f.sent.at(-1).text, /Mode eksekusi: Ketat/);
});

test("a stale Always Allow card cannot change the account mode", async () => {
  const original = approval();
  const f = fixtures(waiting(original));
  const gateway = await f.create(true);
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  const card = f.sent[0];
  const old = callback(card.message_id);
  f.snapshot(waiting({ ...original, revision: original.revision + 1 }));
  await gateway.handle({ ...old, callback_query: { ...old.callback_query, data: `aa:${original.approvalId}` } });
  await gateway.idle();
  assert.equal(f.decisions.length, 0);
  await gateway.handle(update("/status", 2));
  assert.match(f.sent.at(-1).text, /Mode eksekusi: Ketat/);
});

test("Telegram uses the account's approval choice with exact engine revisions for multiple approvals", async () => {
  const pending = [approval(), approval("a-2")];
  // The status notice also has a button; keep it out of this run so a slow host cannot be mistaken for an approval card.
  const f = fixtures(waiting(...pending), 60_000);
  f.mode("always_allow");
  const gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  assert.deepEqual(f.decisions, pending.map(item => ({ id: item.approvalId,
    body: { expectedRevision: item.revision, proposal: item.proposal, decision: "accept" } })));
  assert.equal(f.sent.filter(item => item.buttons).length, 0);
  assert.equal(f.sent.at(-1).text, ok.finalMessage.content[0].text);
});

test("a transient decision failure keeps the approval card usable and acknowledges the button", async () => {
  const f = fixtures(waiting(approval()));
  const decide = f.client.decideApproval;
  f.client.decideApproval = async () => { throw new Error("temporary outage"); };
  const gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  const card = f.sent.find(item => item.buttons);
  await gateway.handle(callback(card.message_id));
  assert.match(f.answers.at(-1), /coba lagi/i);
  await gateway.handle(callback(card.message_id, "a-1", chat + 1));
  assert.match(f.answers.at(-1), /ditolak/i);
  f.client.decideApproval = decide;
  await gateway.handle(callback(card.message_id));
  await gateway.idle();
  assert.equal(f.decisions.length, 1);
  assert.match(f.edits.at(-1).text, /Disetujui/);
  assert.equal(f.sent.at(-1).text, ok.finalMessage.content[0].text);
});

test("a long task types, edits one silent status, and cleans up after the final reply", async () => {
  const f = fixtures();
  const gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await until(() => f.edits.length > 0 && f.typing.length > 1);
  assert.equal(f.sent.length, 1);
  const notice = f.sent[0];
  assert.match(notice.text, /Viper sedang bekerja/);
  assert.equal(notice.options.silent, true);
  assert.equal(f.edits[0].messageId, notice.message_id);
  f.snapshot(ok);
  await gateway.idle();
  assert.equal(f.sent.at(-1).text, ok.finalMessage.content[0].text);
  assert.deepEqual(f.removed, [notice.message_id]);
  const typing = f.typing.length;
  await delay(30);
  assert.equal(f.typing.length, typing);
});

test("restart restores pending approval buttons and a second message preserves the current run", async () => {
  const f = fixtures(waiting(approval()));
  let gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  const card = f.sent.find(item => item.buttons);
  gateway = await f.create();
  await gateway.handle(update("Kenapa terhenti?", 2));
  await gateway.idle();
  assert.equal(f.started.length, 1);
  assert.equal(f.sent.filter(item => item.buttons).length, 1);
  assert.match(f.sent.at(-1).text, /persetujuan/i);
  await gateway.handle(callback(card.message_id));
  await gateway.idle();
  assert.equal(f.sent.at(-1).text, ok.finalMessage.content[0].text);
});

test("Telegram API encodes chat action, silent status, and keyboard removal", async () => {
  const calls = [];
  const api = new TelegramApi("123:" + "a".repeat(20), async (url, init) => {
    calls.push([new URL(url).pathname.split("/").at(-1), JSON.parse(init.body)]);
    return Response.json({ ok: true, result: { message_id: 1 } });
  }, "https://telegram.invalid");
  await api.typing(chat);
  await api.send(chat, "Viper sedang bekerja", undefined, { silent: true });
  await api.edit(chat, 1, "Disetujui");
  await api.remove(chat, 1);
  assert.deepEqual(calls, [
    ["sendChatAction", { chat_id: chat, action: "typing" }],
    ["sendMessage", { chat_id: chat, text: "Viper sedang bekerja", disable_notification: true }],
    ["editMessageText", { chat_id: chat, message_id: 1, text: "Disetujui", reply_markup: { inline_keyboard: [] } }],
    ["deleteMessage", { chat_id: chat, message_id: 1 }],
  ]);
});

test("stale cards cannot approve a new revision and an account mode change resumes the same run", async () => {
  const old = approval();
  const f = fixtures(waiting(old));
  const gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  const oldCard = f.sent.find(item => item.buttons);
  const amended = { ...old, revision: 3, arguments: { name: "amended" }, proposal: { ...old.proposal, argumentsDigest: "amended" } };
  f.snapshot(waiting(amended));
  await gateway.handle(callback(oldCard.message_id));
  await gateway.idle();
  assert.equal(f.decisions.length, 0);
  assert.match(f.answers.at(-1), /sudah tidak menunggu/);
  assert.notEqual(f.sent.filter(item => item.buttons).at(-1).message_id, oldCard.message_id);
  f.mode("always_allow");
  await gateway.poll(0);
  await gateway.idle();
  assert.deepEqual(f.decisions.map(item => item.body.expectedRevision), [3]);
  assert.equal(f.started.length, 1);
  assert.equal(f.sent.at(-1).text, ok.finalMessage.content[0].text);
});

test("typing stops while waiting for input and on /stop", async () => {
  const f = fixtures();
  const gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await until(() => f.typing.length > 0);
  f.snapshot({ status: "waiting_for_input", inputQuestion: "Pilih format?" });
  await gateway.idle();
  assert.match(f.sent.at(-1).text, /Pilih format/);
  const typing = f.typing.length;
  await delay(30);
  assert.equal(f.typing.length, typing);
  await gateway.handle(update("/stop", 2));
  await gateway.idle();
  assert.equal(gateway.paused, true);
  assert.match(f.sent.at(-1).text, /1 pekerjaan dibatalkan/);
});

test("a failed final delivery resumes at the last successful message part", async () => {
  const f = fixtures({ ...ok, finalMessage: { content: [{ type: "text", text: "a".repeat(4000) + "b".repeat(501) }] } });
  const send = f.api.send;
  f.api.send = async (id, text, buttons, options) => {
    if (text.startsWith("b")) throw new Error("temporary send failure");
    return send(id, text, buttons, options);
  };
  const gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  assert.equal(f.sent.filter(item => item.text.startsWith("a")).length, 1);
  f.api.send = send;
  await gateway.poll(0);
  await gateway.idle();
  assert.equal(f.sent.filter(item => item.text.startsWith("a")).length, 1);
  assert.equal(f.sent.at(-1).text, "b".repeat(501));
});

// A permanent rejection used to retry forever and left the chat answering "Viper sedang bekerja"
// while nothing was running (2026-12-21: 579 retries over 4 hours).
test("a permanently rejected answer releases the chat instead of retrying forever", async () => {
  const f = fixtures({ ...ok });
  const send = f.api.send;
  let rejections = 0;
  f.api.send = async (id, text, buttons, options) => {
    if (text === ok.finalMessage.content[0].text) {
      rejections += 1;
      throw new TelegramApiError("Bad Request: message is too long", 400);
    }
    return send(id, text, buttons, options);
  };
  const gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  assert.equal(rejections, 1, "the rejected answer is attempted once");
  assert.match(f.sent.at(-1).text, /tidak bisa dikirim/i, "the chat is told the answer failed");
  const before = rejections;
  await gateway.poll(0);
  await gateway.idle();
  assert.equal(rejections, before, "no retry of a permanent rejection");
  await gateway.handle(update("halo", 2));
  await gateway.idle();
  assert.ok(!/Viper sedang bekerja/.test(f.sent.at(-1).text), "the chat is not stuck on the busy marker");
  assert.equal(f.started.length, 2, "a new message starts real work again");
});

// Review 2026-12-22: the release cleared activeRunId unconditionally, so a rejection that lands after the chat moved to a
// newer run (e.g. /stop then a new message) wiped the newer run's busy marker.
test("a permanently rejected answer of an older run leaves a newer run's chat state alone", async () => {
  const f = fixtures({ ...ok });
  const send = f.api.send;
  let gateway;
  f.api.send = async (id, text, buttons, options) => {
    if (text === ok.finalMessage.content[0].text) {
      gateway.chat(id).activeRunId = "run-newer";
      throw new TelegramApiError("Forbidden: bot was blocked by the user", 403);
    }
    return send(id, text, buttons, options);
  };
  gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  const chatId = f.sent.at(-1)?.id ?? f.sent[0].id;
  assert.equal(gateway.chat(chatId).activeRunId, "run-newer");
});

// A non-API error (a plain bug) is "transient", and reconcile() retried it on every poll without end.
test("a delivery that keeps failing with a non-API error gives up after a bounded number of attempts", async () => {
  const f = fixtures({ ...ok });
  const send = f.api.send;
  let attempts = 0;
  f.api.send = async (id, text, buttons, options) => {
    if (text === ok.finalMessage.content[0].text) { attempts += 1; throw new TypeError("boom"); }
    return send(id, text, buttons, options);
  };
  const gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  for (let i = 0; i < 20; i += 1) { await gateway.poll(0); await gateway.idle(); }
  assert.ok(attempts >= 2 && attempts <= 10, `bounded retries, got ${attempts}`);
  const before = attempts;
  await gateway.poll(0);
  await gateway.idle();
  assert.equal(attempts, before, "no further retries after giving up");
  assert.ok(f.sent.some(item => /Chat dibebaskan/.test(item.text)), "the chat is told it was released");
  await gateway.handle(update("halo", 2));
  await gateway.idle();
  assert.ok(!/Viper sedang bekerja/.test(f.sent.at(-1).text), "the chat is not stuck on the busy marker");
});

test("/stop frees a chat whose finished run could not be delivered", async () => {
  const f = fixtures({ ...ok });
  const send = f.api.send;
  f.api.send = async (id, text, buttons, options) => {
    if (text === ok.finalMessage.content[0].text) throw new TypeError("boom");
    return send(id, text, buttons, options);
  };
  const gateway = await f.create();
  await gateway.handle(update("Buat laporan"));
  await gateway.idle();
  await gateway.handle(update("/stop", 2));
  await gateway.idle();
  await gateway.handle(update("/resume", 3));
  await gateway.idle();
  await gateway.handle(update("halo", 4));
  await gateway.idle();
  assert.ok(!/Viper sedang bekerja/.test(f.sent.at(-1).text), "the chat is usable after /stop");
});

async function fixtureSession(config) {
  const db = await openProDatabase(config.database);
  try {
    await migrateDatabase(db);
    await migrateProDatabase(db);
    const store = new AuthStore(db);
    const owner = await store.createOwner({ actorId: "telegram-fixture", displayName: "Fixture", email: "telegram@example.test", password: "fixture-password" });
    await store.completeOnboarding(owner.id, owner.displayName);
    return (await store.issue(owner.id, "session")).token;
  } finally { await db.end(); }
}

function fakeBot(realFetch) {
  const queue = [], calls = [];
  const events = new EventEmitter();
  // One budget for the complete exchange, with 10s left for teardown. A slow first
  // model/tool turn can use spare time from the later approvals on a busy runner.
  const deadline = AbortSignal.timeout(50_000);
  async function waitFor(stage, ready) {
    while (!ready()) {
      try { await once(events, "delivery", { signal: deadline }); }
      catch (error) {
        if (!deadline.aborted) throw error;
        const recent = calls.filter(c => c.method !== "getUpdates").slice(-5).map(c => c.method);
        assert.fail(`Timed out waiting for ${stage}. Recent Telegram methods: ${recent.join(", ")}`);
      }
    }
  }
  let messageId = 0;
  const fetcher = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    assert.equal(url.hostname, "api.telegram.org", "fixture allows only loopback and mocked Telegram calls");
    const method = url.pathname.split("/").at(-1);
    const doc = init.body instanceof FormData ? init.body.get("document") : undefined;
    const body = doc
      ? { chat_id: init.body.get("chat_id"), filename: doc.name, content: await doc.text() }
      : JSON.parse(init.body);
    const call = { method, body };
    calls.push(call);
    if (method === "getMe") return Response.json({ ok: true, result: { id: 123456, username: "fixture_bot" } });
    if (method === "getUpdates") {
      await delay(20, undefined, { signal: init.signal });
      return Response.json({ ok: true, result: queue.splice(0) });
    }
    events.emit("delivery");
    if (method === "sendMessage" || method === "sendDocument") {
      call.messageId = ++messageId;
      return Response.json({ ok: true, result: { message_id: messageId } });
    }
    return Response.json({ ok: true, result: true });
  };
  return { fetcher, queue, calls, waitFor };
}

async function examplePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

const report = "item,total\nfixture,42\n";

// The injected model bypasses createConfiguredModelBinding, which normally wires up the Engine delta bus.
const engineDist = new URL(".", import.meta.resolve("viper-engine"));
const { withDeltaPublishing } = await import(new URL("./bootstrap/streaming-model.js", engineDist).href);
const { processDeltas } = await import(new URL("./application/streaming/delta-bus.js", engineDist).href);

function fileModel(_config, clock) {
  const usage = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };
  const gateway = {
    capabilities: { toolCalling: true, streaming: true, structuredOutput: false, contentTypes: ["text", "json"] },
    generate: async (request, options) => {
      const latest = request.messages.findLastIndex(message => message.role === "user");
      const results = request.messages.slice(latest + 1).filter(message => message.role === "tool");
      const file = `output/${request.runId}.csv`;
      const call = (action, name, args) => ({ ok: true, usage, decision: { kind: "tool_calls", content: [],
        calls: [{ id: `fixture-${action}-${request.runId}`, name, arguments: args }] } });
      const input = request.messages[latest]?.content ?? [];
      const origin = input.filter(block => block.type === "text" && block.text === "Via Telegram");
      assert.equal(origin.length, 1);
      assert.ok(!input.some(block => block.type === "json" && block.data?.kind === "viper_input_origin_v1"));
      const selection = input.find(block => block.type === "json" && block.data?.kind === "ask_user_answer");
      if (selection) return { ok: true, usage, decision: { kind: "final",
        content: [{ type: "text", text: `Format dipilih: ${selection.data.selected.join(",")}` }] } };
      if (input.some(block => block.type === "text" && block.text === "Tanya format")) return call("ask", "viper_ask_user", {
        question: "Format mana?", options: [{ id: "csv", label: "CSV" }, { id: "pdf", label: "PDF" }], allowFreeText: false,
      });
      if (results.length === 0) {
        await delay(400);
        return call("write", "os__os_file_write", { path: file, content: report });
      }
      if (results.length === 1 && results[0].outcome === "success") {
        return call("publish", "os__artifact_publish", { paths: [file] });
      }
      const success = results.length === 2 && results.every(result => result.outcome === "success");
      await options.onEvent?.({ type: "text_delta", modelCallId: request.modelCallId, text: "Menyusun laporan fixture ☑️" });
      await delay(850);
      const text = success ? "Laporan fixture selesai." : "Laporan fixture ditolak.";
      return { ok: true, usage, decision: { kind: "final", content: [{ type: "text", text }] } };
    },
  };
  return { provider: "anthropic", model: "fixture", gateway: withDeltaPublishing(gateway, processDeltas, clock) };
}

test("paired bot shares browser approvals, answers Engine Ask, delivers the final answer, and sends authorized files", { timeout: 60_000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "viper-telegram-e2e-"));
  const config = { ...parseAppConfig({ VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: root, VIPER_CURSOR_SECRET: "c".repeat(64),
    VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0", VIPER_PRO_SINGLETON_WAIT_MS: "0", VIPER_SAFE_MODE: "true" }),
    listen: { host: "127.0.0.1", port: await examplePort() } };
  const realFetch = globalThis.fetch;
  const bot = fakeBot(realFetch);
  let host;
  try {
    const session = await fixtureSession(config);
    globalThis.fetch = bot.fetcher;
    host = await startPro(config, { createModel: fileModel });
    const request = async (method, route, body) => {
      const response = await realFetch(host.address + route, { method, headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5_000) });
      const data = await response.json();
      assert.equal(response.status, 200, JSON.stringify(data));
      return data;
    };
    await request("PUT", TELEGRAM_BASE, { botToken: "123456:" + "a".repeat(30), allowedUsers: [chat] });
    bot.queue.push(update("/start"));
    await bot.waitFor("pairing", () => bot.calls.some(call => call.method === "sendMessage" && /Terhubung/.test(call.body.text)));
    await request("PUT", modePath, { mode: "always_allow" });
    bot.queue.push(update("Buat laporan otomatis", 2));
    const documents = () => bot.calls.filter(call => call.method === "sendDocument");
    const cards = () => bot.calls.filter(call => call.body.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith("ok:"));
    await bot.waitFor("automatic report", () => documents().length > 0);
    assert.equal(documents().length, 1);
    assert.ok(bot.calls.some(call => call.method === "sendChatAction"));
    assert.equal(cards().length, 0);
    const final = bot.calls.findIndex(call => call.method === "sendMessage" && call.body.text === "Laporan fixture selesai.");
    assert.ok(final >= 0, "the durable final answer is delivered");
    assert.equal(bot.calls.filter(call => call.method === "sendMessageDraft").length, 0, JSON.stringify(bot.calls.filter(call => /sendMessage(Draft)?$/.test(call.method))));
    assert.equal(documents()[0].body.chat_id, String(chat));
    assert.match(documents()[0].body.filename, /\.csv$/);
    assert.equal(documents()[0].body.content, report);
    await request("PUT", modePath, { mode: "ask" });
    bot.queue.push(update("Buat laporan dengan izin", 3));
    await bot.waitFor("write approval", () => cards().length > 0);
    const card = cards()[0];
    const data = card.body.reply_markup.inline_keyboard[0][0].callback_data;
    bot.queue.push(callback(card.messageId, data.slice(3)));
    await bot.waitFor("publish approval", () => cards().length >= 2);
    assert.equal(cards().length, 2);
    const publish = cards()[1];
    const always = publish.body.reply_markup.inline_keyboard.flat().find(button => button.callback_data.startsWith("aa:"));
    assert.ok(always);
    const changeMode = callback(publish.messageId).callback_query;
    bot.queue.push({ update_id: 11, callback_query: { ...changeMode, data: always.callback_data } });
    await bot.waitFor("approved report", () => documents().length >= 2);
    assert.equal(documents().length, 2);
    assert.equal(cards().length, 2);
    assert.ok(bot.calls.some(call => call.method === "answerCallbackQuery" && /Disetujui/.test(call.body.text)));
    assert.equal((await request("GET", modePath)).mode, "always_allow");
    bot.queue.push(update("Tanya format", 12));
    const askCard = () => bot.calls.find(call => call.method === "sendMessage"
      && call.body.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith("ask:"));
    await bot.waitFor("format question", askCard);
    const ask = askCard();
    const button = ask.body.reply_markup.inline_keyboard[0][0];
    assert.equal(button.text, "CSV");
    const query = callback(ask.messageId).callback_query;
    bot.queue.push({ update_id: 13, callback_query: { ...query, data: button.callback_data } });
    await bot.waitFor("format confirmation", () => bot.calls.some(call => call.method === "sendMessage" && call.body.text === "Format dipilih: csv"));
  } finally {
    await host?.close();
    globalThis.fetch = realFetch;
    await rm(root, { recursive: true, force: true, maxRetries: 4 });
  }
});
