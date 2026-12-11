import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";

const owner = 100;
const completed = { status: "completed", finalMessage: { role: "assistant", content: [{ type: "text", text: "kabar dari follow-up" }] } };

async function setup(view) {
  let state = { offset: 0, paused: false, chats: { [owner]: { conversationId: "conv" } } };
  const sent = [];
  const api = { updates: async () => [], send: async (_id, text) => { sent.push(text); return { message_id: sent.length }; },
    edit: async () => {}, remove: async () => {}, typing: async () => {}, answer: async () => {} };
  const client = {
    createConversation: async () => ({ conversationId: "conv" }), startRun: async () => ({ runId: "x" }),
    conversation: async () => view(), run: async id => ({ runId: id, conversationId: "conv", revision: 1, ...completed }),
    decideApproval: async () => {}, cancel: async () => completed, async *events() {},
  };
  const gateway = await new TelegramGateway({ api, client, allowedChats: new Set([owner]), allowedUsers: new Set([owner]), maxAutoContinue: 0, log: () => {},
    adoptPollMs: 5, store: { load: async () => structuredClone(state), save: async value => { state = structuredClone(value); } },
    follow: { pollMs: 4, timeoutMs: 1000 }, activity: { typingDelayMs: 1, typingIntervalMs: 8, statusDelayMs: 12, statusUpdateMs: 12 } }).init();
  return { gateway, sent };
}

test("a run the engine starts in the paired conversation is delivered to Telegram", async () => {
  let live = true;
  const f = await setup(() => ({ conversationId: "conv", messages: [], ...(live ? { activeRun: { id: "run-sched", status: "running", revision: 1 } } : {}) }));
  for (let i = 0; i < 100 && !f.sent.some(text => text.includes("kabar dari follow-up")); i += 1) { await delay(10); live = false; }
  await f.gateway.close();
  assert.equal(f.sent.filter(text => text.includes("kabar dari follow-up")).length, 1);
});

test("a settled active run is not adopted", async () => {
  const f = await setup(() => ({ conversationId: "conv", messages: [], activeRun: { id: "run-old", status: "completed", revision: 3 } }));
  await delay(60);
  await f.gateway.close();
  assert.deepEqual(f.sent, []);
});
