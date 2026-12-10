// The per-run system message must not sit in front of the whole history, or every new run rewrites the full prompt cache.
import assert from "node:assert/strict";
import test from "node:test";
import { placeRunContextAtRunStart, runContextPlacementEnabled, RunContextMemory, RUN_CONTEXT_ID } from "../src/runtime/run-context-placement.ts";

const sys = (id, text) => ({ id, role: "system", content: [{ type: "text", text }] });
const user = (id, text) => ({ id, role: "user", content: [{ type: "text", text }] });
const call = (id, callId) => ({ id, role: "assistant", content: [], toolCalls: [{ id: callId, name: "os_grep", arguments: {} }] });
const result = (id, callId, text) => ({ id, role: "tool", toolCallId: callId, outcome: "success", content: [{ type: "text", text }] });
const final = (id, text) => ({ id, role: "assistant", content: [{ type: "text", text }] });
const place = (memory, context, history) => placeRunContextAtRunStart([sys("s0", "STATIC"), sys(RUN_CONTEXT_ID, context), ...history], memory);
const json = value => JSON.stringify(value);

test("the run context moves from the system position into the user message that started the run", () => {
  const memory = new RunContextMemory();
  const input = [sys("s0", "STATIC"), sys(RUN_CONTEXT_ID, "Hari ini: X"), user("u1", "old"), call("a1", "c1"), result("t1", "c1", "r"), user("u2", "new task"), call("a2", "c2"), result("t2", "c2", "r2")];
  const out = placeRunContextAtRunStart(input, memory);
  assert.equal(out.length, input.length - 1);
  assert.deepEqual(out.filter(m => m.role === "system").map(m => m.id), ["s0"], "only the static system message stays in front");
  const prompt = out.find(m => m.id === "u2");
  assert.match(prompt.content[0].text, /^<viper_run_context>[\s\S]*Hari ini: X[\s\S]*<\/viper_run_context>$/);
  assert.equal(prompt.content[1].text, "new task", "the user's own text is kept after the context");
  assert.equal(out.find(m => m.id === "u1"), input[2], "an earlier prompt without remembered context is untouched (same object)");
});

test("across runs the whole previous request stays a byte-identical prefix: earlier prompts keep the context they were sent with", () => {
  const memory = new RunContextMemory();
  const run1History = [user("u1", "first"), call("a1", "c1"), result("t1", "c1", "x".repeat(500))];
  const run1Last = place(memory, "topics A, day 1", run1History);
  const run2History = [...run1History, final("f1", "done"), user("u2", "second"), call("a2", "c2"), result("t2", "c2", "y")];
  const run2First = place(memory, "topics B, day 2", run2History.slice(0, 5));
  assert.equal(json(run2First.slice(0, run1Last.length)), json(run1Last), "run 2 starts with run 1's last request, unchanged");
  assert.match(run2First.find(m => m.id === "u1").content[0].text, /topics A, day 1/, "u1 keeps run 1's context, not run 2's");
  assert.match(run2First.find(m => m.id === "u2").content[0].text, /topics B, day 2/);
  const run2Last = place(memory, "topics B, day 2", run2History);
  const run3 = place(memory, "topics C", [...run2History, final("f2", "ok"), user("u3", "third")]);
  assert.equal(json(run3.slice(0, run2Last.length)), json(run2Last), "and run 3 starts with run 2's last request");
});

test("a changed run context reaches the model at the latest tool result without rewriting the earlier prefix", () => {
  const memory = new RunContextMemory();
  const step1 = place(memory, "ctx v1", [user("u1", "task")]);
  const step2 = place(memory, "ctx v2 (live status changed)", [user("u1", "task"), call("a1", "c1"), result("t1", "c1", "r")]);
  assert.equal(json(step2.slice(0, step1.length)), json(step1), "initial prefix stays unchanged");
  assert.match(json(step2.at(-1)), /ctx v2 \(live status changed\)/);
  const step3 = place(memory, "ctx v2 (live status changed)", [user("u1", "task"), call("a1", "c1"), result("t1", "c1", "r"), call("a2", "c2"), result("t2", "c2", "next")]);
  assert.equal(json(step3.slice(0, step2.length)), json(step2), "update remains anchored on later calls");
  const step4 = place(memory, "ctx v3", [user("u1", "task"), call("a1", "c1"), result("t1", "c1", "r"), call("a2", "c2"), result("t2", "c2", "next")]);
  assert.equal(json(step4.slice(0, step2.length)), json(step2));
  assert.match(json(step4.at(-1)), /ctx v3/);
});

test("context changes before the first tool result replace the initial context instead of being lost", () => {
  const memory = new RunContextMemory();
  place(memory, "first", [user("u1", "task")]);
  const changed = place(memory, "new context", [user("u1", "task")]);
  assert.match(json(changed), /new context/);
  assert.doesNotMatch(json(changed), /Instruksi sistem Viper[^]*first/);
});

test("compaction summaries are not treated as the run's prompt; without a prompt or a run context nothing changes", () => {
  const memory = new RunContextMemory();
  const summary = { id: "context-abc", role: "user", content: [{ type: "text", text: "summary" }] };
  const out = placeRunContextAtRunStart([sys("s0", "S"), sys(RUN_CONTEXT_ID, "ctx"), user("u1", "task"), summary], memory);
  assert.match(out.find(m => m.id === "u1").content[0].text, /viper_run_context/);
  assert.equal(out.find(m => m.id === "context-abc"), summary);
  const noPrompt = [sys("s0", "S"), sys(RUN_CONTEXT_ID, "ctx"), summary];
  assert.equal(placeRunContextAtRunStart(noPrompt, memory), noPrompt, "nothing to attach to: original layout");
  const noContext = [sys("s0", "S"), user("u1", "task")];
  assert.equal(placeRunContextAtRunStart(noContext, memory), noContext);
});

test("an empty run context adds no block; memory is bounded; the env switch restores the old layout", () => {
  const memory = new RunContextMemory();
  const out = placeRunContextAtRunStart([sys("s0", "S"), sys(RUN_CONTEXT_ID, "   "), user("u1", "task")], memory);
  assert.equal(out.length, 2);
  assert.equal(out[1].content.length, 1);
  for (let i = 0; i < 5100; i++) memory.remember(`m${i}`, "t");
  assert.equal(memory.size, 5000);
  assert.equal(memory.get("m0"), undefined, "oldest entries are dropped");
  assert.equal(runContextPlacementEnabled({}), true);
  assert.equal(runContextPlacementEnabled({ VIPER_RUN_CONTEXT_PLACEMENT: "system" }), false);
});

test("across turns within visible history, repeated topic lines are omitted from newer user prompts without altering u1", () => {
  const memory = new RunContextMemory();
  const sharedTopic = "PYTHON: rule line 1\nPYTHON: rule line 2\nHari ini: 2026-12-02";
  const u1 = [user("u1", "first"), call("a1", "c1"), result("t1", "c1", "ok")];
  const req1 = place(memory, sharedTopic, u1);
  const u2 = [...u1, final("f1", "done"), user("u2", "next")];
  const req2 = place(memory, `${sharedTopic}\nKODE: edit carefully`, u2);
  assert.equal(json(req2.slice(0, req1.length)), json(req1), "earlier turn prefix stays byte-identical");
  const u2Text = req2.find(m => m.id === "u2").content[0].text;
  assert.doesNotMatch(u2Text, /PYTHON: rule line 1/, "already-visible topic lines are not repeated");
  assert.match(u2Text, /KODE: edit carefully/, "new topic is still included");
  // A cutoff can change mid-run, when the current prompt is already remembered.
  const sameRunAfterCut = place(memory, `${sharedTopic}\nKODE: edit carefully`, [user("context-sum", "summary"), user("u2", "next")]);
  const restored = sameRunAfterCut.find(m => m.id === "u2").content[0].text;
  assert.match(restored, /PYTHON: rule line 1/);
  assert.match(restored, /KODE: edit carefully/);
  // A subsequent user turn also gets the full topics when the prior anchors are absent.
  const compacted = [user("context-sum", "summary"), user("u3", "continue after compact")];
  const req3 = place(memory, sharedTopic, compacted);
  assert.match(req3.find(m => m.id === "u3").content[0].text, /PYTHON: rule line 1/);
});

test("repeated context updates anchored on the same tool result do not overwrite the already-sent prefix", () => {
  const memory = new RunContextMemory();
  memory.remember("u1", "ctx v1");
  memory.update("u1", "ctx v1\nextra 1", "t1");
  memory.update("u1", "ctx v1\nextra 1\nextra 2", "t1");
  assert.equal(memory.updateFor("u1"), undefined);
  assert.equal(memory.updateFor("t1"), "extra 1");
});
