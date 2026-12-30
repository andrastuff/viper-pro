// A core restart must not change the text of earlier prompts, or the next call rewrites the whole history to the prompt cache.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CompactionStabilizer } from "../src/runtime/compaction-stabilizer.ts";
import { rememberedFacts, rememberToolFacts, restoreFacts, withCompactedFacts } from "../src/runtime/compacted-facts.ts";
import { PromptMemoryFile, promptMemoryFileEnabled } from "../src/runtime/prompt-memory-file.ts";
import { placeRunContextAtRunStart, RunContextMemory, RUN_CONTEXT_ID } from "../src/runtime/run-context-placement.ts";

const text = value => [{ type: "text", text: value }];
const sys = (id, value) => ({ id, role: "system", content: text(value) });
const user = (id, value) => ({ id, role: "user", content: text(value) });
const tool = (id, value) => ({ id, role: "tool", toolCallId: `c-${id}`, outcome: "success", content: text(value) });
const place = (context, live, history) => placeRunContextAtRunStart([sys("s0", "STATIC"), sys(RUN_CONTEXT_ID, live), ...history], context);
const parts = () => ({ context: new RunContextMemory(), stabilizer: new CompactionStabilizer() });
async function folder(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prompt-memory-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return path.join(dir, ".viper", "prompt-memory.json");
}
/** What a restart does: save on shutdown, then load into empty memories. */
async function restart(file, before) {
  await new PromptMemoryFile(file, before).save();
  const after = parts();
  assert.equal(await new PromptMemoryFile(file, after).load(), true);
  return after;
}

test("after a restart the earlier request is still a byte-identical prefix, updates included", async t => {
  const file = await folder(t), before = parts();
  const run1 = [user("u1", "first"), tool("t1", "x")];
  place(before.context, "topic A\nstatus 1", run1.slice(0, 1));
  const sent = place(before.context, "topic A\nstatus 2", run1);
  assert.match(JSON.stringify(sent), /Latest context update/);
  const next = [...run1, user("u2", "second")];

  const after = await restart(file, before);
  const resumed = place(after.context, "topic A\nstatus 3", next);
  assert.equal(JSON.stringify(resumed.slice(0, sent.length)), JSON.stringify(sent));
  assert.equal(JSON.stringify(resumed), JSON.stringify(place(before.context, "topic A\nstatus 3", next)), "same as without a restart");

  const forgotten = place(new RunContextMemory(), "topic A\nstatus 3", next);
  assert.notEqual(JSON.stringify(forgotten.slice(0, sent.length)), JSON.stringify(sent), "the bug: an empty memory changes the old prompt");
});

test("a restart in the middle of a run repeats no line the model already has", async t => {
  const file = await folder(t), before = parts(), history = [user("u1", "go"), tool("t1", "x"), tool("t2", "y")];
  place(before.context, "a", history.slice(0, 1));
  place(before.context, "a\nb", history.slice(0, 2));
  const after = await restart(file, before);
  assert.equal(JSON.stringify(place(after.context, "a\nb\nc", history)), JSON.stringify(place(before.context, "a\nb\nc", history)));
});

test("the reused summary survives; a malformed one is dropped", async t => {
  const file = await folder(t), before = parts(), boundary = user("u5", "now");
  const summary = digest => user("context-1", JSON.stringify({ kind: "historical_excerpts_v1", excerpt: "old", sourceDigest: digest }));
  before.stabilizer.apply("conv", [summary("one"), boundary]);
  const after = await restart(file, before);
  assert.deepEqual(after.stabilizer.apply("conv", [summary("two"), boundary])[0], summary("one"));
  const strict = new CompactionStabilizer();
  strict.restore([["a", null], ["b", { key: "k", message: { role: "system", id: "context-1", content: text("x") } }], "c", ["d", { key: "k", message: { id: "context-1", role: "user", content: [] } }]]);
  assert.deepEqual(strict.snapshot(), []);
});

test("kept lines of compacted tool output are saved", async t => {
  const file = await folder(t);
  rememberToolFacts([tool("facts-1", "kode_akhir: LDG-24M-55")]);
  await new PromptMemoryFile(file, parts()).save();
  const saved = JSON.parse(await fs.readFile(file, "utf8")).facts;
  assert.ok(saved.some(([id, line]) => id === "facts-1" && line === "kode_akhir: LDG-24M-55"));
  restoreFacts([["facts-2", "kode: 7"], ["facts-1", "overwritten"], ["bad"], 5]);
  assert.equal(rememberedFacts().get("facts-1"), "kode_akhir: LDG-24M-55", "live data wins over the file");
  const [compacted] = withCompactedFacts([tool("facts-2", "[Tool output compacted (900 bytes omitted)]")]);
  assert.match(JSON.stringify(compacted), /Kept lines: kode: 7/);
});

test("a missing, damaged or foreign file is ignored, and only the owner can read a written one", async t => {
  const file = await folder(t), memory = parts();
  assert.equal(await new PromptMemoryFile(file, memory).load(), false);
  await fs.mkdir(path.dirname(file), { recursive: true });
  for (const content of ["{", "null", "[]", '{"version":99,"context":{"attached":[["u1","x"]]}}']) {
    await fs.writeFile(file, content);
    assert.equal(await new PromptMemoryFile(file, memory).load(), false);
  }
  await fs.writeFile(file, '{"version":1,"context":{"attached":[["u1",5],["u2","ok"],7],"latest":"x"},"summaries":3,"facts":{}}');
  assert.equal(await new PromptMemoryFile(file, memory).load(), true);
  assert.deepEqual([memory.context.get("u1"), memory.context.get("u2")], [undefined, "ok"]);
  memory.context.remember("u3", "new");
  await new PromptMemoryFile(file, memory).save();
  // Windows has no POSIX mode bits (stat reports 0o666); access there comes from the folder's ACL.
  if (process.platform !== "win32") assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});

test("an unchanged memory is not written again, and stop() without start() leaves the file alone", async t => {
  const file = await folder(t), memory = parts(), store = new PromptMemoryFile(file, memory);
  memory.context.remember("u1", "x");
  await store.save();
  await fs.rm(file);
  await store.save();
  await assert.rejects(fs.stat(file));
  memory.context.remember("u2", "y");
  await store.stop();
  await assert.rejects(fs.stat(file));
  store.start();
  await store.stop();
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).context.attached.length, 2);
  assert.equal(promptMemoryFileEnabled({ VIPER_PROMPT_MEMORY_FILE: "off" }), false);
  assert.equal(promptMemoryFileEnabled({}), true);
});
