// Memory of an agent: proposals become cards that only the controller decides; notes stay in the agent's own account.
import assert from "node:assert/strict";
import test from "node:test";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";
import { suggestedMemories } from "../src/channels/telegram/memory-offer.ts";
import { narrowEngineTools } from "../src/custom-agents/prompt.ts";
import { agentTemplates, ANALYST_DRAFT, FULL_ANALYST_DRAFT } from "../src/custom-agents/templates.ts";
import { hostTool } from "../src/custom-agents/tools.ts";

const CONTROLLER = 100, MEMBER = 7, GROUP = -200;
const message = (runId, sequence, value) => ({ event: { type: "message.completed", runId, sequence, conversationId: "c", payload: { message: value } } });
const proposal = (runId, sequence, text, name = "viper_memory_suggest", outcome = "success") => [
  message(runId, sequence, { id: `a${sequence}`, role: "assistant", content: [], toolCalls: [{ id: `call-${sequence}`, name, arguments: {} }] }),
  message(runId, sequence + 1, { id: `t${sequence}`, role: "tool", toolCallId: `call-${sequence}`, outcome, content: [{ type: "json", data: { kind: "viper_memory_suggestion_v1", text, reason: "r", saved: false } }] })];
const stream = events => ({ async *events() { yield* events; } });

test("only the engine's own suggestion tool makes a proposal", async () => {
  const events = [...proposal("run-1", 1, "Gaji pokok = basic_salary."), ...proposal("run-1", 3, "palsu", "os__analyst_query"),
    ...proposal("run-1", 5, "gagal", "viper_memory_suggest", "error"), ...proposal("run-2", 7, "run lain"), ...proposal("run-1", 9, "Gaji pokok = basic_salary.")];
  assert.deepEqual(await suggestedMemories(stream(events), { runId: "run-1", conversationId: "c", lastEventSequence: 20 }, AbortSignal.timeout(1000)), ["Gaji pokok = basic_salary."]);
  assert.deepEqual(await suggestedMemories(stream(events), { runId: "run-1", conversationId: "c", lastEventSequence: 0 }, AbortSignal.timeout(1000)), []);
});

async function group(t, { cards = true, failSave = 0 } = {}) {
  const sent = [], answers = [], edits = [], saved = [], state = {};
  let failures = failSave, n = 0;
  const api = { me: async () => ({ id: 1, username: "analis_bot" }), updates: async () => [], typing: async () => {}, remove: async () => {},
    send: async (chatId, text, buttons) => { sent.push({ chatId, text, buttons }); return { message_id: sent.length }; },
    edit: async (chatId, id, text) => { edits.push({ chatId, id, text }); }, answer: async (_id, text) => { answers.push(text); } };
  const client = { createConversation: async () => ({ conversationId: `conversation-${n += 1}` }), startRun: async () => ({ runId: "run-1" }),
    run: async runId => ({ runId, conversationId: "conversation-1", status: "completed", revision: 1, lastEventSequence: 5, finalMessage: { id: "m", role: "assistant", content: [{ type: "text", text: "Siap." }] } }),
    cancel: async () => {}, ...stream(proposal("run-1", 1, "Gaji pokok = basic_salary.")),
    memory: { save: async (text, key, _signal, scopeConversationId) => { if (failures-- > 0) throw new Error("down");
      saved.push({ text, key, scopeConversationId }); } } };
  const gateway = await new TelegramGateway({ api, client, allowedChats: new Set([CONTROLLER]), allowedUsers: new Set(), openGroups: true, maxAutoContinue: 0, memoryCards: cards, log: () => {},
    store: { load: async () => ({ offset: 0, paused: false, chats: {}, groups: { [GROUP]: { registeredAt: 1, registeredBy: CONTROLLER, followsSchedules: true } } }), save: async value => { Object.assign(state, structuredClone(value)); } },
    follow: { pollMs: 2, timeoutMs: 1000 } }).init();
  t.after(() => gateway.close());
  const chat = { id: GROUP, type: "supergroup", title: "Tim" };
  await gateway.handle({ update_id: 1, message: { message_id: 1, chat, from: { id: MEMBER, username: "anggota" }, text: "@analis_bot ingat gaji pokok = basic_salary" } });
  for (let i = 0; i < 100 && !(cards ? sent.some(item => item.buttons) : sent.some(item => item.text.includes("Siap"))); i += 1) await new Promise(resolve => setTimeout(resolve, 10));
  if (!cards) await new Promise(resolve => setTimeout(resolve, 50));
  const card = sent.find(item => item.buttons?.[0]?.[0]?.callback_data?.startsWith("mem:"));
  const tap = (userId, index) => gateway.handle({ update_id: 2, callback_query: { id: "q", from: { id: userId }, data: card.buttons[0][index].callback_data, message: { message_id: 9, chat } } });
  return { gateway, chat, sent, answers, edits, saved, state, card, tap };
}

test("a member's request makes a group card, and a member saves it for this group only, once", async t => {
  const f = await group(t, { failSave: 1 });
  assert.match(f.card.text, /Gaji pokok = basic_salary\./);
  assert.match(f.card.text, /Berlaku hanya di grup ini/);
  assert.ok(Buffer.byteLength(f.card.buttons[0][0].callback_data) <= 64, "Telegram's limit");
  await f.tap(MEMBER, 0);
  assert.match(f.answers.at(-1), /gagal/);
  assert.equal(f.state.chats[GROUP].memoryOffers.length, 1, "a failed save keeps the card");
  await f.tap(MEMBER, 0); await f.tap(MEMBER, 0);
  assert.deepEqual(f.saved.map(item => item.text), ["Gaji pokok = basic_salary."]);
  assert.equal(f.saved[0].scopeConversationId, "conversation-1", "the group's own memory, not the account's");
  assert.match(f.edits[0].text, /Tersimpan di memori grup ini/);
  assert.match(f.answers.at(-1), /tidak berlaku/);
});

test("a rejected proposal stores nothing, and a bot without the tool shows no card", async t => {
  const f = await group(t);
  await f.tap(MEMBER, 1);
  assert.deepEqual([f.saved.length, f.state.chats[GROUP].memoryOffers.length], [0, 0]);
  assert.equal((await group(t, { cards: false })).card, undefined);
});

test("outside a group a card is account-wide and still only the controller decides", async t => {
  const sent = [], answers = [], saved = [];
  let n = 0;
  const api = { me: async () => ({ id: 1, username: "analydg_bot" }), updates: async () => [], typing: async () => {}, remove: async () => {},
    send: async (chatId, text, buttons) => { sent.push({ chatId, text, buttons }); return { message_id: sent.length }; },
    edit: async () => {}, answer: async (_id, text) => { answers.push(text); } };
  const client = { createConversation: async () => ({ conversationId: `conversation-${n += 1}` }), startRun: async () => ({ runId: "run-1" }),
    run: async runId => ({ runId, conversationId: "conversation-1", status: "completed", revision: 1, lastEventSequence: 5, finalMessage: { id: "m", role: "assistant", content: [{ type: "text", text: "Siap." }] } }),
    cancel: async () => {}, ...stream(proposal("run-1", 1, "Gaji pokok = basic_salary.")),
    memory: { save: async (text, key, _signal, scopeConversationId) => { saved.push({ text, key, scopeConversationId }); } } };
  const gateway = await new TelegramGateway({ api, client, allowedChats: new Set([100]), allowedUsers: new Set(), openGroups: false, maxAutoContinue: 0, memoryCards: true, log: () => {},
    store: { load: async () => ({ offset: 0, paused: false, chats: {}, groups: {} }), save: async () => {} }, follow: { pollMs: 2, timeoutMs: 1000 } }).init();
  t.after(() => gateway.close());
  const chat = { id: 100, type: "private" };
  await gateway.handle({ update_id: 1, message: { message_id: 1, chat, from: { id: 100, username: "pengendali" }, text: "ingat gaji pokok = basic_salary" } });
  for (let i = 0; i < 100 && !sent.some(item => item.buttons); i += 1) await new Promise(resolve => setTimeout(resolve, 10));
  const card = sent.find(item => item.buttons?.[0]?.[0]?.callback_data?.startsWith("mem:"));
  assert.match(card.text, /Berlaku di semua chat/);
  const tap = userId => gateway.handle({ update_id: 2, callback_query: { id: "q", from: { id: userId }, data: card.buttons[0][0].callback_data, message: { message_id: 9, chat } } });
  await tap(MEMBER);
  assert.equal(saved.length, 0, "a non-controller decides nothing account-wide");
  await tap(100);
  assert.deepEqual([saved.length, saved[0].scopeConversationId], [1, undefined]);
});

test("/new keeps the earlier conversation of the chat within reach", async t => {
  const f = await group(t);
  await f.gateway.handle({ update_id: 3, message: { message_id: 3, chat: f.chat, from: { id: CONTROLLER }, text: "/new@analis_bot" } });
  assert.deepEqual([f.state.chats[GROUP].conversationId, f.state.chats[GROUP].pastConversationIds], [undefined, ["conversation-1"]]);
});

test("the model sees memory tools only when they are ticked", () => {
  const actorId = "agent-00000000-0000-4000-8000-000000000001", names = tools => tools.map(tool => tool.name);
  const offered = ["viper_memory_search", "viper_memory_suggest", "viper_memory_correct", "os__analyst_query"].map(name => ({ name, inputSchema: {} }));
  const seen = tools => names(narrowEngineTools(offered, actorId, { get: () => ({ actorId, tools, subAgents: [] }) }));
  assert.deepEqual(seen([]), ["os__analyst_query"]);
  assert.deepEqual(seen(["viper_memory_search"]), ["viper_memory_search", "os__analyst_query"]);
  assert.deepEqual(seen(["viper_memory_correct"]), ["viper_memory_correct", "os__analyst_query"]);
  assert.equal(narrowEngineTools(offered, "owner", { get: () => undefined }), offered);
});

test("the analyst template adds helpers without any server access, and is offered only when complete", () => {
  assert.deepEqual(FULL_ANALYST_DRAFT.tools.filter(hostTool), []);
  assert.ok(ANALYST_DRAFT.tools.every(name => FULL_ANALYST_DRAFT.tools.includes(name)));
  assert.equal(agentTemplates(FULL_ANALYST_DRAFT.tools.map(name => ({ name }))).length, 1);
  assert.equal(agentTemplates(ANALYST_DRAFT.tools.map(name => ({ name }))).length, 0);
});
