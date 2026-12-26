import test from "node:test";
import assert from "node:assert/strict";
import { acceptSkillOffer, offerSkill, SKILL_OFFER_COOLDOWN_MS, SKILL_OFFER_MIN_TOOLS } from "../src/channels/telegram/skill-offer.ts";

function setup(tools, chat = { conversationId: "c1" }, chatId = 7) {
  const sent = [], answers = [];
  const api = { send: async (...args) => { sent.push(args); return { message_id: 1 }; }, answer: async (_id, text) => { answers.push(text); } };
  const client = { async *events() { for (let i = 1; i <= tools; i++) { yield { event: { type: "tool.started", sequence: 2 * i - 1 } }; yield { event: { type: "tool.completed", sequence: 2 * i } }; } } };
  const offer = { api, client, chat, chatId, signal: new AbortController().signal, persist: async () => {}, now: () => 1_000_000_000 };
  return { offer, sent, answers, chat, api, run: { status: "completed", evidence: { runId: "run-a", lastEventSequence: 2 * tools } } };
}
const tap = (runId = "run-a") => ({ id: "q", data: `skill:${runId}` });

test("only long private tasks get an offer, at most once per cooldown", async () => {
  for (const s of [setup(SKILL_OFFER_MIN_TOOLS - 1), setup(SKILL_OFFER_MIN_TOOLS, { conversationId: "c1" }, -100)]) {
    await offerSkill(s.offer, s.run);
    assert.equal(s.sent.length, 0);
  }
  const s = setup(SKILL_OFFER_MIN_TOOLS);
  await offerSkill(s.offer, { ...s.run, status: "failed" });
  await offerSkill(s.offer, s.run);
  await offerSkill(s.offer, s.run);
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0][2][0][0].callback_data, "skill:run-a");
  await offerSkill({ ...s.offer, now: () => 1_000_000_000 + SKILL_OFFER_COOLDOWN_MS }, s.run);
  assert.equal(s.sent.length, 2);
});

test("a failing event stream never breaks the delivery", async () => {
  const s = setup(SKILL_OFFER_MIN_TOOLS);
  s.offer.client = { events() { throw new Error("gone"); } };
  await offerSkill(s.offer, s.run);
  assert.equal(s.sent.length, 0);
});

test("one tap starts the skill run; busy, repeated and stale taps do not", async () => {
  const s = setup(SKILL_OFFER_MIN_TOOLS);
  await offerSkill(s.offer, s.run);
  const accept = (query, busy = false) => acceptSkillOffer(s.api, query, s.chat, busy, async () => {});
  assert.equal(await accept(tap(), true), undefined);
  assert.equal(await accept(tap("run-old")), undefined);
  assert.match(await accept(tap()), /skill_propose/);
  assert.equal(await accept(tap()), undefined);
  s.chat.skillOffer = { at: 1, runId: "run-a", conversationId: "c1" };
  s.chat.conversationId = "c2";
  assert.equal(await accept(tap()), undefined);
});
