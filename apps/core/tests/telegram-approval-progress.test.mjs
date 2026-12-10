import assert from "node:assert/strict";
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
import { TelegramApi } from "../src/channels/telegram/api.ts";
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

function fixtures(initial = { status: "running" }) {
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
    edit: async (id, messageId, text) => { edits.push({ id, messageId, text }); },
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
  const create = () => new TelegramGateway({
    api, client, allowedChats: new Set([chat]), maxAutoContinue: 0, log: () => {},
    store: { load: async () => structuredClone(state), save: async value => { state = structuredClone(value); } },
    readApprovalMode: async () => mode,
    activity: { typingDelayMs: 1, typingIntervalMs: 8, statusDelayMs: 12, statusUpdateMs: 12 },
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

test("Telegram uses the account's approval choice with exact engine revisions for multiple approvals", async () => {
  const pending = [approval(), approval("a-2")];
  const f = fixtures(waiting(...pending));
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
  let messageId = 0;
  const fetcher = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    assert.equal(url.hostname, "api.telegram.org", "fixture allows only loopback and mocked Telegram calls");
    const method = url.pathname.split("/").at(-1);
    const body = JSON.parse(init.body);
    const call = { method, body };
    calls.push(call);
    if (method === "getMe") return Response.json({ ok: true, result: { id: 123456, username: "fixture_bot" } });
    if (method === "getUpdates") {
      await delay(20, undefined, { signal: init.signal });
      return Response.json({ ok: true, result: queue.splice(0) });
    }
    if (method === "sendMessage") {
      call.messageId = ++messageId;
      return Response.json({ ok: true, result: { message_id: messageId } });
    }
    return Response.json({ ok: true, result: true });
  };
  return { fetcher, queue, calls };
}

async function examplePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

function fileModel() {
  const usage = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };
  return { provider: "anthropic", model: "fixture", gateway: {
    capabilities: { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ["text", "json"] },
    generate: async request => {
      const latest = request.messages.findLastIndex(message => message.role === "user");
      if (request.messages.slice(latest + 1).some(message => message.role === "tool")) {
        const outcome = request.messages.at(-1).outcome;
        const text = outcome === "success" ? "Laporan fixture selesai." : "Laporan fixture ditolak.";
        return { ok: true, usage, decision: { kind: "final", content: [{ type: "text", text }] } };
      }
      await delay(400);
      return { ok: true, usage, decision: { kind: "tool_calls", content: [], calls: [{
        id: `fixture-${request.runId}`, name: "os__os_file_write", arguments: { path: `${request.runId}.txt`, content: "fixture" },
      }] } };
    },
  } };
}

test("real Pro API, SQLite, Engine approvals and the paired bot share the browser setting", { timeout: 30_000 }, async () => {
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
    await until(() => bot.calls.some(call => call.method === "sendMessage" && /Terhubung/.test(call.body.text)));
    await request("PUT", modePath, { mode: "always_allow" });
    bot.queue.push(update("Buat laporan otomatis", 2));
    await until(() => bot.calls.some(call => call.method === "sendMessage" && call.body.text === "Laporan fixture selesai."), 8000);
    assert.ok(bot.calls.some(call => call.method === "sendChatAction"));
    assert.equal(bot.calls.filter(call => call.body.reply_markup?.inline_keyboard?.length).length, 0);
    await request("PUT", modePath, { mode: "ask" });
    bot.queue.push(update("Buat laporan dengan izin", 3));
    await until(() => bot.calls.some(call => call.body.reply_markup?.inline_keyboard?.length), 8000);
    const cards = bot.calls.filter(call => call.body.reply_markup?.inline_keyboard?.length);
    assert.equal(cards.length, 1);
    const data = cards[0].body.reply_markup.inline_keyboard[0][0].callback_data;
    bot.queue.push(callback(cards[0].messageId, data.slice(3)));
    await until(() => bot.calls.filter(call => call.method === "sendMessage" && call.body.text === "Laporan fixture selesai.").length === 2, 8000);
    assert.ok(bot.calls.some(call => call.method === "answerCallbackQuery" && /Disetujui/.test(call.body.text)));
  } finally {
    await host?.close();
    globalThis.fetch = realFetch;
    await rm(root, { recursive: true, force: true, maxRetries: 4 });
  }
});
