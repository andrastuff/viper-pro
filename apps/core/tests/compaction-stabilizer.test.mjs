// Cache reuse must preserve every message retained by the engine.
import assert from "node:assert/strict";
import test from "node:test";
import { CompactionStabilizer, compactionStabilizerEnabled } from "../src/runtime/compaction-stabilizer.ts";

const sys = (id, text) => ({ id, role: "system", content: [{ type: "text", text }] });
const user = (id, text = "u") => ({ id, role: "user", content: [{ type: "text", text }] });
const summary = (digest, count) => ({ id: `context-${digest}`, role: "user", content: [{ type: "text", text: JSON.stringify({ kind: "historical_excerpts_v1", omittedMessages: count, sourceDigest: digest, excerpt: "archived evidence" }) }] });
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

test("every engine-retained message remains available as the cut moves", () => {
  const stabilizer = new CompactionStabilizer();
  const all = [...history(60), user("p2", "next task"), call(100), result(100)];
  for (const cut of [1, 3, 11, 31]) {
    const input = engineRequest(all, cut, "d" + cut);
    const sent = stabilizer.apply("conv", input);
    assert.ok(valid(sent));
    assert.deepEqual(sent.slice(2), input.slice(2));
  }
});

test("a new run with the same cut but a new digest (engine puts the run id in it) keeps the frozen summary", () => {
  const stabilizer = new CompactionStabilizer();
  const all = [...history(40), user("p2", "next")];
  const first = stabilizer.apply("conv", engineRequest(all, 11, "run-a"));
  const second = stabilizer.apply("conv", engineRequest(all, 11, "run-b"));
  assert.equal(json(second), json(first));
});

test("changed excerpts at the same boundary never reuse stale evidence", () => {
  const stabilizer = new CompactionStabilizer();
  const all = [...history(30), user("p2", "current task")];
  const first = engineRequest(all, 11, "d1");
  stabilizer.apply("conv", first);
  const later = engineRequest(all, 11, "d2");
  later[1].content[0].text = later[1].content[0].text.replace("archived evidence", "updated evidence");
  assert.deepEqual(stabilizer.apply("conv", later), later);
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
