// The engine's compaction summary moves almost every step; the stabilizer freezes it so the prompt prefix stays cacheable.
import assert from "node:assert/strict";
import test from "node:test";
import { CompactionStabilizer, compactionStabilizerEnabled } from "../src/runtime/compaction-stabilizer.ts";

const sys = (id, text) => ({ id, role: "system", content: [{ type: "text", text }] });
const user = (id, text = "u") => ({ id, role: "user", content: [{ type: "text", text }] });
const summary = (digest, count) => ({ id: `context-${digest}`, role: "user", content: [{ type: "text", text: JSON.stringify({ omittedMessages: count, digest }) }] });
const call = id => ({ id: `a${id}`, role: "assistant", content: [], toolCalls: [{ id: `c${id}`, name: "os_grep", arguments: {} }] });
const result = id => ({ id: `t${id}`, role: "tool", toolCallId: `c${id}`, outcome: "success", content: [{ type: "text", text: "x".repeat(400) }] });

/** History of one long run: prompt p1, then n tool steps. */
function history(steps) {
  const out = [user("p1", "long task")];
  for (let i = 0; i < steps; i++) out.push(call(i), result(i));
  return out;
}

/** What the engine sends: system, a summary covering the first `cut` history messages (new digest every time), the rest. */
function engineRequest(all, cut, digest) {
  return [sys("s0", "STATIC"), summary(digest, cut), ...all.slice(cut)];
}

const json = value => JSON.stringify(value);
const valid = messages => {
  const calls = new Set(messages.flatMap(message => (message.toolCalls ?? []).map(item => item.id)));
  return messages.every(message => message.role !== "tool" || calls.has(message.toolCallId));
};

test("no summary (history fits): the request passes unchanged", () => {
  const stabilizer = new CompactionStabilizer();
  const input = [sys("s0", "S"), ...history(3)];
  assert.equal(stabilizer.apply("conv", input), input);
});

test("while the engine's cut creeps forward, the sent prefix stays byte-identical until the next jump", () => {
  const stabilizer = new CompactionStabilizer();
  // run prompt as LAST history user message so the cut may move through the tool steps of an earlier part
  const all = [...history(60), user("p2", "next task"), call(100), result(100)];
  let previous;
  let prefixChanges = 0;
  const steps = 30;
  for (let step = 0; step < steps; step++) {
    const cut = 1 + step * 2; // engine drops one more turn (call+result) per step
    const sent = stabilizer.apply("conv", engineRequest(all, cut, `d${step}`));
    assert.ok(valid(sent), "tool calls and results stay paired");
    assert.ok(sent.length <= engineRequest(all, cut, "x").length, "never larger than what the engine prepared");
    if (previous) {
      const shared = sent.findIndex((message, index) => json(message) !== json(previous[index]));
      if (shared !== -1 && shared < Math.min(previous.length, sent.length)) prefixChanges++;
    }
    previous = sent;
  }
  assert.ok(prefixChanges <= 6, `prefix changed on ${prefixChanges} of ${steps - 1} steps (engine alone: ${steps - 1})`);
  assert.ok(prefixChanges >= 1, "it still moves forward in jumps");
});

test("a new run with the same cut but a new digest (engine puts the run id in it) keeps the frozen summary", () => {
  const stabilizer = new CompactionStabilizer();
  const all = [...history(40), user("p2", "next")];
  const first = stabilizer.apply("conv", engineRequest(all, 11, "run-a"));
  const second = stabilizer.apply("conv", engineRequest(all, 11, "run-b"));
  assert.equal(json(second), json(first));
});

test("the current run's prompt is never cut, and the summary says more was left out", () => {
  const stabilizer = new CompactionStabilizer();
  const all = [...history(30), user("p2", "current task"), call(200), result(200)];
  const sent = stabilizer.apply("conv", engineRequest(all, 59, "d"));
  assert.ok(sent.some(message => message.id === "p2"), "run prompt kept");
  assert.ok(valid(sent));
  const big = stabilizer.apply("conv2", engineRequest([...history(80), user("p9")], 21, "d"));
  const note = big[1].content.at(-1).text;
  assert.match(note, /pesan lebih baru juga dikeluarkan/);
  assert.equal(big[1].id, "context-d", "the engine's summary id is kept (the engine checks it)");
});

test("conversations are independent; the switch restores the engine layout", () => {
  const stabilizer = new CompactionStabilizer();
  const all = [...history(40), user("p2")];
  const a = stabilizer.apply("a", engineRequest(all, 11, "x"));
  const b = stabilizer.apply("b", engineRequest(all, 31, "y"));
  assert.notEqual(json(a), json(b));
  assert.equal(compactionStabilizerEnabled({}), true);
  assert.equal(compactionStabilizerEnabled({ VIPER_COMPACTION_STABILIZER: "off" }), false);
});
