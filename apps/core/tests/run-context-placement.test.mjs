// The per-run system message must not sit in front of the whole history, or every new run rewrites the full prompt cache.
import assert from "node:assert/strict";
import test from "node:test";
import { placeRunContextAtRunStart, runContextPlacementEnabled, RUN_CONTEXT_ID } from "../src/runtime/run-context-placement.ts";

const sys = (id, text) => ({ id, role: "system", content: [{ type: "text", text }] });
const user = (id, text) => ({ id, role: "user", content: [{ type: "text", text }] });
const call = (id, callId) => ({ id, role: "assistant", content: [], toolCalls: [{ id: callId, name: "os_grep", arguments: {} }] });
const result = (id, callId, text) => ({ id, role: "tool", toolCallId: callId, outcome: "success", content: [{ type: "text", text }] });

test("the run context moves from the system position into the user message that started the run", () => {
  const input = [sys("viper-pro-instructions", "STATIC"), sys(RUN_CONTEXT_ID, "Hari ini: X"), user("u1", "old"), call("a1", "c1"), result("t1", "c1", "r"), user("u2", "new task"), call("a2", "c2"), result("t2", "c2", "r2")];
  const out = placeRunContextAtRunStart(input);
  assert.equal(out.length, input.length - 1);
  assert.deepEqual(out.filter(m => m.role === "system").map(m => m.id), ["viper-pro-instructions"], "only the static system message stays in front");
  const prompt = out.find(m => m.id === "u2");
  assert.match(prompt.content[0].text, /^<viper_run_context>[\s\S]*Hari ini: X[\s\S]*<\/viper_run_context>$/);
  assert.equal(prompt.content[1].text, "new task", "the user's own text is kept after the context");
  assert.equal(out.find(m => m.id === "u1"), input[2], "earlier turns are untouched (same object)");
  assert.equal(out.at(-1), input.at(-1));
});

test("cache stability: between two runs every message before the previous run's prompt is byte-identical", () => {
  const history1 = [user("u1", "first"), call("a1", "c1"), result("t1", "c1", "x".repeat(500))];
  const run1 = placeRunContextAtRunStart([sys("s0", "STATIC"), sys(RUN_CONTEXT_ID, "topics A, day 1"), ...history1]);
  const history2 = [...history1, user("u2", "second"), call("a2", "c2"), result("t2", "c2", "y")];
  const run2 = placeRunContextAtRunStart([sys("s0", "STATIC"), sys(RUN_CONTEXT_ID, "topics B, day 2"), ...history2]);
  // run1 attached its context to u1; run2 attaches to u2, so u1 is plain again: the first difference is at u1 (index 1), not at index 1 of
  // a 300k-token history in front of everything. Everything run2 adds after u2 is new anyway.
  assert.equal(JSON.stringify(run2[0]), JSON.stringify(run1[0]), "the static system prefix is identical across runs");
  const third = placeRunContextAtRunStart([sys("s0", "STATIC"), sys(RUN_CONTEXT_ID, "topics C"), ...history2, user("u3", "third")]);
  // run2 = [s0, u1, a1, t1, u2+ctxB, a2, t2]; third = [s0, u1, a1, t1, u2, a2, t2, u3+ctxC]
  assert.equal(JSON.stringify(third.slice(0, 4)), JSON.stringify(run2.slice(0, 4)), "run 3 shares with run 2 everything before run 2's prompt");
  assert.notEqual(JSON.stringify(third[4]), JSON.stringify(run2[4]), "the previous run's prompt loses its context block: the rewrite starts there (one run of history, not all of it)");
});

test("within a run the layout is stable from step to step (only appends)", () => {
  const base = [sys("s0", "STATIC"), sys(RUN_CONTEXT_ID, "ctx"), user("u1", "task")];
  const step1 = placeRunContextAtRunStart(base);
  const step2 = placeRunContextAtRunStart([...base, call("a1", "c1"), result("t1", "c1", "r")]);
  assert.equal(JSON.stringify(step2.slice(0, step1.length)), JSON.stringify(step1));
});

test("compaction summaries are not treated as the run's prompt; without a prompt or a run context nothing changes", () => {
  const summary = { id: "context-abc", role: "user", content: [{ type: "text", text: "summary" }] };
  const out = placeRunContextAtRunStart([sys("s0", "S"), sys(RUN_CONTEXT_ID, "ctx"), user("u1", "task"), summary]);
  assert.match(out.find(m => m.id === "u1").content[0].text, /viper_run_context/);
  assert.equal(out.find(m => m.id === "context-abc"), summary);
  const noPrompt = [sys("s0", "S"), sys(RUN_CONTEXT_ID, "ctx"), summary];
  assert.equal(placeRunContextAtRunStart(noPrompt), noPrompt, "nothing to attach to: original layout");
  const noContext = [sys("s0", "S"), user("u1", "task")];
  assert.equal(placeRunContextAtRunStart(noContext), noContext);
});

test("an empty run context is dropped instead of adding an empty block; the env switch restores the old layout", () => {
  const out = placeRunContextAtRunStart([sys("s0", "S"), sys(RUN_CONTEXT_ID, "   "), user("u1", "task")]);
  assert.equal(out.length, 2);
  assert.equal(out[1].content.length, 1);
  assert.equal(runContextPlacementEnabled({}), true);
  assert.equal(runContextPlacementEnabled({ VIPER_RUN_CONTEXT_PLACEMENT: "system" }), false);
  assert.equal(runContextPlacementEnabled({ VIPER_RUN_CONTEXT_PLACEMENT: "tail" }), true);
});
