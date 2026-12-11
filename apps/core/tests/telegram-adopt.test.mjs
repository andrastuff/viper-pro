import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";

const owner = 100;
const completed = { status: "completed", finalMessage: { role: "assistant", content: [{ type: "text", text: "kabar dari follow-up" }] } };

async function setup(discoverRun, chat = { conversationId: "conv", runCursor: 1 }) {
  let state = { offset: 0, paused: false, chats: { [owner]: chat } };
  const sent = [];
  const api = { updates: async () => [], send: async (_id, text) => { sent.push(text); return { message_id: sent.length }; },
    edit: async () => {}, remove: async () => {}, typing: async () => {}, answer: async () => {} };
  const client = {
    createConversation: async () => ({ conversationId: "conv" }), startRun: async () => ({ runId: "x" }),
    discoverRun, run: async id => ({ runId: id, conversationId: "conv", revision: 1, ...completed }),
    decideApproval: async () => {}, cancel: async () => completed, async *events() {},
  };
  const connect = () => new TelegramGateway({ api, client, allowedChats: new Set([owner]), allowedUsers: new Set([owner]), maxAutoContinue: 0, log: () => {},
    adoptPollMs: 5, store: { load: async () => structuredClone(state), save: async value => { state = structuredClone(value); } },
    follow: { pollMs: 4, timeoutMs: 1000 }, activity: { typingDelayMs: 1, typingIntervalMs: 8, statusDelayMs: 12, statusUpdateMs: 12 } }).init();
  return { gateway: await connect(), connect, sent, current: () => state.chats[owner] };
}

async function until(check) {
  for (let i = 0; i < 200; i++) { if (check()) return; await delay(10); }
  assert.fail("Telegram run state did not settle");
}

test("a run settled before the poll is sent once, even with a stale replay after restart", async (t) => {
  let polls = 0;
  const f = await setup(async () => { polls++; return { position: 2, runId: "run-sched" }; });
  t.after(() => f.gateway.close());
  await until(() => f.current().runCursor === 2 && !f.current().activeRunId && polls >= 2);
  await f.gateway.close();
  const reopened = await f.connect();
  t.after(() => reopened.close());
  await until(() => polls >= 4);
  assert.deepEqual(f.sent, ["kabar dari follow-up"]);
});

test("an existing chat bookmarks its history before following new runs", async (t) => {
  const f = await setup(async (_id, after) => after === undefined ? { position: 10 } : null, { conversationId: "conv" });
  t.after(() => f.gateway.close());
  await until(() => f.current().runCursor === 10);
  assert.deepEqual(f.sent, []);
});

test("a Telegram-delivered run is acknowledged without replay before the next web run", async (t) => {
  const f = await setup(async (_id, after) => after === 1 ? { position: 2, runId: "telegram-run" }
    : after === 2 ? { position: 3, runId: "web-run" } : null,
  { conversationId: "conv", runCursor: 1, deliveredRunIds: ["telegram-run"] });
  t.after(() => f.gateway.close());
  await until(() => f.current().runCursor === 3 && !f.current().activeRunId);
  assert.deepEqual(f.sent, ["kabar dari follow-up"]);
  assert.deepEqual(f.current().deliveredRunIds, []);
});
