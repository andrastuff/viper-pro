import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { EngineClientFailure } from "viper-engine";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";
import { prepareTelegramRun } from "../src/channels/telegram/start-run.ts";
import { rememberRunDelivery } from "../src/channels/telegram/adopt.ts";

const modelsOf = (count) => Array.from({ length: count }, (_, i) => ({ id: `q${i + 1}`, name: `Model ${i + 1}` }));
const owner = 100;
const catalog = {
  current: { provider: "anthropic", model: "m1", effort: "high" },
  providers: [
    { id: "anthropic", name: "Anthropic", enabled: true, models: [{ id: "m1", name: "Model Satu" }, { id: "m2", name: "Model Dua" }] },
    { id: "qwen", name: "Qwen", enabled: true, models: modelsOf(45) },
    { id: "openai", name: "OpenAI", enabled: false, models: [{ id: "x", name: "Tersembunyi" }] },
  ],
};

async function setup(models, options = {}) {
  let state = { offset: 0, paused: false, chats: {} };
  const sent = [], answers = [];
  const api = { updates: async offset => (options.updates ?? []).filter(update => update.update_id >= offset),
    send: async (_id, text, buttons) => { sent.push({ text, buttons }); return { message_id: sent.length }; },
    edit: async () => {}, remove: async () => {}, typing: async () => {}, answer: async (_id, text) => { answers.push(text); } };
  const client = { createConversation: async () => ({ conversationId: "c" }), startRun: options.startRun ?? (async () => ({ runId: "r" })), run: async () => ({}),
    decideApproval: async () => {}, cancel: async () => ({}), conversation: async () => ({}), async *events() {}, ...(models ? { models } : {}) };
  const gateway = await new TelegramGateway({ api, client, allowedChats: new Set([owner]), allowedUsers: new Set([owner]), maxAutoContinue: 0, log: () => {},
    store: { load: async () => structuredClone(state), save: async value => { state = structuredClone(value); } } }).init();
  const command = (text, id) => gateway.handle(message(text, id));
  const tap = (data, id, messageId = 1) => gateway.handle({ update_id: id, callback_query: { id: `cb${id}`, from: { id: owner }, data, message: { message_id: messageId, chat: { id: owner, type: "private" } } } });
  return { sent, answers, command, tap, gateway, state: () => state };
}

function message(text, id) {
  return { update_id: id, message: { message_id: id, chat: { id: owner, type: "private" }, from: { id: owner }, text } };
}

test("a missing model credential acknowledges the rejected message so /model can switch providers", async t => {
  const selected = [];
  const active = { provider: "chatgpt", model: "gpt-6.1-terra", effort: "high" };
  const bridge = { id: "chatgpt", name: "ChatGPT", enabled: true, models: [{ id: active.model, name: "GPT Terra" }] };
  const f = await setup({
    catalog: async () => ({ current: active, providers: [bridge, ...catalog.providers] }),
    currentEffort: async () => "high",
    select: async choice => { selected.push(choice); return { ok: true }; },
  }, {
    updates: [message("Halo", 2), message("/model", 3), message("/status", 4)],
    startRun: async () => { throw new EngineClientFailure("HTTP_ERROR", { status: 409 }); },
  });
  t.after(() => f.gateway.close());
  await f.gateway.poll(0);
  assert.equal(f.state().offset, 5);
  assert.equal(f.state().chats[owner].pendingStart, undefined);
  assert.match(f.sent[0].text, /Ketik \/model/);
  const menu = f.sent[1];
  assert.match(menu.text, /GPT Terra \(khusus sesi Web\)/);
  assert.deepEqual(menu.buttons.map(([button]) => button.text), ["Anthropic (2)", "Qwen (45)"]);
  await f.tap(menu.buttons[0][0].callback_data, 6);
  await f.tap(f.sent.at(-1).buttons[0][0].callback_data, 7);
  assert.deepEqual(selected, [{ provider: "anthropic", model: "m1" }]);
});

test("a transient Core rejection retains the update and effort for retry", async t => {
  const f = await setup({ currentEffort: async () => "high" }, {
    updates: [message("Halo", 2)],
    startRun: async () => { throw new EngineClientFailure("HTTP_ERROR", { status: 503 }); },
  });
  t.after(() => f.gateway.close());
  await assert.rejects(f.gateway.poll(0), { code: "HTTP_ERROR", status: 503 });
  assert.equal(f.state().offset, 0);
  assert.equal(f.state().chats[owner].pendingStart.effort, "high");
});

test("/model can open a menu and save a choice while work is paused", async t => {
  const selected = [];
  const f = await setup({
    catalog: async signal => { signal.throwIfAborted(); return catalog; },
    select: async (choice, signal) => { signal.throwIfAborted(); selected.push(choice); return { ok: true }; },
  });
  t.after(() => f.gateway.close());
  await f.command("/stop", 1);
  await f.command("/model", 2);
  await f.tap(f.sent.at(-1).buttons[0][0].callback_data, 3);
  await f.tap(f.sent.at(-1).buttons[1][0].callback_data, 4);
  assert.equal(f.state().paused, true);
  assert.deepEqual(selected, [{ provider: "anthropic", model: "m2" }]);
});

test("/mode marks the current effort and only the current menu can update the shared preference", async t => {
  const selected = [];
  const f = await setup({ catalog: async () => catalog, select: async choice => { selected.push(choice); return { ok: true }; } });
  t.after(() => f.gateway.close());
  await f.command("/mode", 1);
  assert.deepEqual(f.sent[0].buttons.map(row => row[0].text), ["Cepat", "Seimbang", "✓ Mendalam"]);
  await f.command("/effort", 2);
  await f.tap("mde:high", 3, 1);
  assert.match(f.answers.at(-1), /kedaluwarsa/);
  await f.tap("mde:low", 4, 2);
  assert.deepEqual(selected, [{ effort: "low" }]);
  assert.match(f.answers.at(-1), /Cepat disimpan/);
  await f.tap("mde:high", 5, 2);
  assert.deepEqual(selected, [{ effort: "low" }]);
});

test("retrying a Telegram start after a Web preference change preserves the original effort", async () => {
  let effort = "low";
  let state = { conversationId: "conv" };
  const sent = [];
  const client = { models: { currentEffort: async () => effort },
    startRun: async (_conversation, body) => {
      sent.push(body);
      if (sent.length === 1) throw new Error("connection lost");
      return { runId: "run" };
    } };
  const start = chat => prepareTelegramRun(client, chat, "Halo", "telegram-key", 0,
    async () => { state = structuredClone(chat); }, AbortSignal.timeout(1000));
  await assert.rejects(start(structuredClone(state)), /connection lost/);
  effort = "high";
  assert.equal(await start(structuredClone(state)), "run");
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(sent[1].options.effort, "low");
  assert.equal(state.pendingStart, undefined);
});

test("an accepted Telegram start can be adopted after a lost response without redelivery on retry", async () => {
  const chat = { conversationId: "conv", adoptedRunId: "run", pendingStart: { key: "retry", effort: "high" } };
  rememberRunDelivery(chat, "run");
  const client = { models: { currentEffort: async () => "low" }, startRun: async () => ({ runId: "run" }) };
  assert.equal(await prepareTelegramRun(client, chat, "Halo", "retry", 0, async () => {}, AbortSignal.timeout(1000), 4), undefined);
  assert.equal(chat.activeRunId, undefined);
  assert.equal(chat.lastTextUpdateId, 4);
});

test("/model lists enabled models, marks the current one and switches on tap", async () => {
  const selected = [];
  const f = await setup({ catalog: async () => catalog, select: async choice => { selected.push(choice); return { ok: true }; } });
  await f.command("/model", 1);
  const [menu] = f.sent;
  assert.deepEqual(menu.buttons.map(row => row[0].text), ["✅ Anthropic (2)", "Qwen (45)"]);
  assert.match(menu.text, /Model aktif: Model Satu/);
  await f.tap(menu.buttons[0][0].callback_data, 2);
  const models = f.sent.at(-1);
  assert.deepEqual(models.buttons.map(row => row[0].text), ["✅ Model Satu", "Model Dua"]);
  await f.tap(models.buttons[1][0].callback_data, 3);
  assert.deepEqual(selected, [{ provider: "anthropic", model: "m2" }]);
  assert.match(f.sent.at(-1).text, /Model diganti ke m2/);
  await f.gateway.close();
});

test("a long provider list is paged instead of truncated", async () => {
  const selected = [];
  const f = await setup({ catalog: async () => catalog, select: async choice => { selected.push(choice); return { ok: true }; } });
  await f.command("/model", 1);
  await f.tap(f.sent[0].buttons[1][0].callback_data, 2);
  const first = f.sent.at(-1);
  assert.equal(first.buttons.length, 21); // 20 models + nav row
  assert.match(first.text, /\(1–20 dari 45\)/);
  assert.deepEqual(first.buttons.at(-1).map(b => b.text), ["Berikutnya ›"]);
  await f.tap(first.buttons.at(-1)[0].callback_data, 3);
  assert.match(f.sent.at(-1).text, /\(21–40 dari 45\)/);
  await f.tap(f.sent.at(-1).buttons.at(-1)[1].callback_data, 4);
  const last = f.sent.at(-1);
  assert.match(last.text, /\(41–45 dari 45\)/);
  await f.tap(last.buttons[4][0].callback_data, 5); // q45: the model a 40-item cap used to hide
  assert.deepEqual(selected, [{ provider: "qwen", model: "q45" }]);
  await f.gateway.close();
});

test("a stale or unknown model button is refused without selecting", async () => {
  const selected = [];
  const f = await setup({ catalog: async () => catalog, select: async choice => { selected.push(choice); return { ok: true }; } });
  await f.tap("mdm:3", 1);
  assert.deepEqual(selected, []);
  assert.match(f.answers[0], /kedaluwarsa/);
  await f.gateway.close();
});

test("a rejected selection reports the engine's reason", async () => {
  const f = await setup({ catalog: async () => catalog, select: async () => ({ ok: false, message: "Model tidak tersedia" }) });
  await f.command("/model", 1);
  await f.tap("mdp:0", 2);
  await f.tap("mdm:0", 3);
  assert.equal(f.answers.at(-1), "Model tidak tersedia");
  await f.gateway.close();
});

test("/model without a models port explains that it is unsupported", async () => {
  const f = await setup(undefined);
  await f.command("/model", 1);
  assert.match(f.sent[0].text, /belum didukung/);
  await f.gateway.close();
});
