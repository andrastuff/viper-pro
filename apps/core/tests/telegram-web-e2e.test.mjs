import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { createEngineClient, migrateDatabase } from "viper-engine";
import { AuthStore } from "../src/auth/store.ts";
import { createTelegramClient } from "../src/channels/telegram/core-client.ts";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";
import { parseAppConfig } from "../src/config/env.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { startPro } from "../src/runtime/start.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";

const chat = 678;
const destination = "output/reconnect-fixture.txt";
const answer = "Laporan CSV selesai.";
const explanation = "Saya menemukan dua format.";
const waitMs = 25_000;
const engineDist = new URL(".", import.meta.resolve("viper-engine"));
const { withDeltaPublishing } = await import(new URL("./bootstrap/streaming-model.js", engineDist).href);
const { processDeltas } = await import(new URL("./application/streaming/delta-bus.js", engineDist).href);

async function browserSession(config) {
  const db = await openProDatabase(config.database);
  try {
    await migrateDatabase(db);
    await migrateProDatabase(db);
    const auth = new AuthStore(db);
    const owner = await auth.createOwner({ actorId: "reconnect-owner", displayName: "Fixture",
      email: "reconnect@example.test", password: "fixture-password" });
    await auth.completeOnboarding(owner.id, owner.displayName);
    return (await auth.issue(owner.id, "session")).token;
  } finally { await db.end(); }
}

async function localPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

function fixtureModel(waitForBrowser, beforeAskReturns) {
  const unavailable = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };
  return (_config, clock) => {
    const gateway = { capabilities: { toolCalling: true, streaming: true, structuredOutput: false, contentTypes: ["text", "json"] },
      async generate(request, options) {
        const call = (name, args) => ({ ok: true, usage: unavailable, decision: { kind: "tool_calls", content: [],
          calls: [{ id: name + "-" + request.runId, name, arguments: args }] } });
        const lastUser = request.messages.findLastIndex(message => message.role === "user");
        const input = request.messages[lastUser].content;
        const selection = input.find(block => block.type === "json" && block.data?.kind === "ask_user_answer");
        if (!selection) {
          assert.ok(!input.some(block => block.type === "text" && block.text === "Via Telegram"));
          await waitForBrowser;
          await options.onEvent?.({ type: "reasoning_delta", modelCallId: request.modelCallId });
          await options.onEvent?.({ type: "tool_call_delta", modelCallId: request.modelCallId,
            toolCallId: "fixture-tool", argumentsDelta: '{"fixture":"PRIVATE_PROVIDER_FRAGMENT"}' });
          await options.onEvent?.({ type: "text_delta", modelCallId: request.modelCallId, text: explanation });
          await beforeAskReturns;
          return call("viper_ask_user", { question: "Format mana?", allowFreeText: false,
            options: [{ id: "csv", label: "CSV" }, { id: "pdf", label: "PDF" }] });
        }
        assert.deepEqual(selection.data.selected, ["csv"]);
        const results = request.messages.slice(lastUser + 1).filter(message => message.role === "tool");
        if (results.length === 0) return call("os__os_file_write", { path: destination, content: "csv,42\n" });
        assert.equal(results.length, 1);
        assert.equal(results[0].outcome, "success");
        return { ok: true, usage: unavailable, decision: { kind: "final", content: [{ type: "text", text: answer }] } };
      },
    };
    return { model: "deepseek-v4.1-flash", provider: "qwen", gateway: withDeltaPublishing(gateway, processDeltas, clock) };
  };
}

function mockBot(runId, conversationId) {
  let state = { offset: 0, paused: false, chats: { [chat]: { conversationId, activeRunId: runId, autoContinues: 0 } } };
  const messages = [], edits = [], receipts = [];
  const api = {
    updates: async () => [], send: async (_chat, text, buttons) => {
      const id = messages.length + 1;
      messages.push({ id, text, buttons });
      return { message_id: id };
    },
    edit: async (_chat, id, text, buttons) => { edits.push({ id, text, buttons }); },
    answer: async (_id, text) => { receipts.push(text); },
    typing: async () => {}, remove: async () => {},
  };
  const store = { load: async () => structuredClone(state), save: async next => { state = structuredClone(next); } };
  return { messages, edits, receipts, connect: client => new TelegramGateway({ client, api, store,
    allowedChats: new Set([chat]), maxAutoContinue: 0, readApprovalMode: async () => "ask",
    follow: { pollMs: 30, timeoutMs: waitMs }, log: () => {},
  }).init() };
}

function assertSingleDispatch(directory, runId) {
  const db = new DatabaseSync(path.join(directory, "engine.db"), { readOnly: true });
  try {
    const attempts = db.prepare("SELECT attempt, result_kind FROM tool_call_attempts WHERE run_id = ?").all(runId);
    assert.deepEqual(attempts.map(row => [row.attempt, row.result_kind]), [[1, "succeeded"]]);
  } finally { db.close(); }
}

async function until(read, label) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(25);
  }
  assert.fail(label);
}

const button = (bot, prefix) => bot.messages.find(message => message.buttons?.flat()
  .some(item => item.callback_data.startsWith(prefix)));
const press = (gateway, card, prefix, event) => gateway.handle({ update_id: event,
  callback_query: { id: "click-" + event, from: { id: chat },
    message: { message_id: card.id, chat: { id: chat, type: "private" } },
    data: card.buttons.flat().find(item => item.callback_data.startsWith(prefix)).callback_data },
});

async function disconnectDuringDelta(address, token, runId, start) {
  const lifetime = new AbortController();
  const response = await fetch(address + "/api/v1/runs/" + runId + "/events", {
    headers: { authorization: "Bearer " + token, accept: "text/event-stream", "X-Viper-Run-Progress": "1" },
    signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(waitMs)]),
  });
  try {
    assert.equal(response.status, 200);
    const frames = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream());
    const reader = frames.getReader();
    let cursor;
    const progress = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        assert.equal(done, false, "the browser must receive a live delta");
        if (value.id) cursor = value.id;
        if (value.event === "step.started") start();
        if (value.event === "run.progress") {
          assert.equal(value.id, undefined);
          assert.ok(!value.data.includes("PRIVATE_PROVIDER_FRAGMENT"));
          progress.push(JSON.parse(value.data).phase);
        }
        if (value.event === "message.delta") {
          assert.equal(JSON.parse(value.data).delta, explanation);
          assert.deepEqual(progress, ["reasoning", "tool_call"]);
          assert.ok(cursor);
          return cursor;
        }
      }
    } finally { lifetime.abort(); reader.releaseLock(); }
  } finally { lifetime.abort(); }
}

test("browser SSE reconnect and Telegram Ask/approval survive Core restarts with one write", { timeout: 120_000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "viper-web-telegram-reconnect-"));
  const config = { ...parseAppConfig({ VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: root, VIPER_CURSOR_SECRET: "d".repeat(64),
    VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0", VIPER_PRO_SINGLETON_WAIT_MS: "0", VIPER_SAFE_MODE: "true" }),
    listen: { host: "127.0.0.1", port: await localPort() } };
  const subscribed = Promise.withResolvers();
  const disconnected = Promise.withResolvers();
  const createModel = fixtureModel(subscribed.promise, disconnected.promise);
  const token = await browserSession(config);
  const priorCanary = process.env.VIPER_TOOL_RECALL_CANARY;
  process.env.VIPER_TOOL_RECALL_CANARY = "true";
  let host, gateway;
  let browser, bot;
  const boot = async () => {
    host = await startPro(config, { createModel });
    browser = createEngineClient({ baseUrl: host.address, getToken: async () => token, requestTimeoutMs: waitMs });
    if (bot) gateway = await bot.connect(createTelegramClient(host.address, token));
  };
  const restart = async () => {
    await gateway.close();
    await host.close();
    await boot();
  };
  try {
    await boot();
    const { conversationId } = await browser.createConversation();
    const { runId } = await browser.startRun(conversationId, { input: { content: [{ type: "text", text: "Buat laporan." }] } }, "browser-fixture");
    bot = mockBot(runId, conversationId);
    gateway = await bot.connect(createTelegramClient(host.address, token));
    const cursor = await disconnectDuringDelta(host.address, token, runId, subscribed.resolve);
    disconnected.resolve();
    const ask = await until(() => button(bot, "ask:"), "Telegram must display Ask");
    const waiting = await browser.run(runId);
    assert.equal(waiting.status, "waiting_for_input");
    await restart();
    await press(gateway, ask, "ask:", 1);
    await press(gateway, ask, "ask:", 2);
    const approval = await until(() => button(bot, "ok:"), "Telegram must display the exact write approval");
    await assert.rejects(browser.submitInput(runId, { inputId: "stale-browser-answer", expectedRevision: waiting.revision,
      input: { content: [{ type: "text", text: "PDF dari kartu lama" }] } }), { code: "REVISION_CONFLICT" });
    const pending = (await browser.run(runId)).pendingApprovals;
    assert.equal(pending.length, 1);
    await restart();
    await press(gateway, approval, "ok:", 3);
    await press(gateway, approval, "ok:", 4);
    await until(async () => (await browser.run(runId)).status === "completed", "the run must resume and settle");
    await assert.rejects(browser.decideApproval(pending[0].approvalId, { expectedRevision: pending[0].revision,
      proposal: pending[0].proposal, decision: "accept" }), { code: "REVISION_CONFLICT" });
    await until(() => bot.messages.some(message => message.text === answer), "Telegram must get one final reply");
    await until(() => [ask, approval].every(card => bot.edits.some(edit => edit.id === card.id && !edit.buttons)), "Telegram must clear both keyboards");
    assert.equal(bot.messages.filter(message => message.text === answer).length, 1);

    const replay = [];
    for await (const item of browser.events(runId, { cursor, signal: AbortSignal.timeout(waitMs) })) {
      replay.push(item.event);
      if (item.event.type === "run.completed") break;
    }
    assert.equal(replay.filter(event => event.type === "run.input_required").length, 1);
    assert.equal(replay.filter(event => event.type === "approval.required").length, 1);
    assert.equal(replay.filter(event => event.type === "tool.completed").length, 1);
    assert.equal(replay.filter(event => event.type === "run.completed").length, 1);
    assert.equal(new Set(replay.map(event => event.sequence)).size, replay.length);
    const { messages } = await browser.conversation(conversationId);
    const texts = messages.flatMap(message => message.content.filter(block => block.type === "text").map(block => block.text));
    assert.equal(texts.filter(text => text === answer).length, 1);
    assert.equal((await browser.run(runId)).pendingApprovals?.length ?? 0, 0);
    assert.equal(await readFile(path.join(root, destination), "utf8"), "csv,42\n");
    assertSingleDispatch(config.database.directory, runId);
  } finally {
    if (priorCanary === undefined) delete process.env.VIPER_TOOL_RECALL_CANARY;
    else process.env.VIPER_TOOL_RECALL_CANARY = priorCanary;
    subscribed.resolve();
    disconnected.resolve();
    await gateway?.close();
    await host?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4 });
  }
});
