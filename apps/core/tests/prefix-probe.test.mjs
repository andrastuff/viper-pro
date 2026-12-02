// The probe names the first message that differs from the previous request of the same run: the thing that decides a prompt-cache miss.
import assert from "node:assert/strict";
import test from "node:test";
import { PrefixProbe } from "../src/runtime/prefix-probe.ts";

const msg = (id, role, text) => ({ id, role, content: [{ type: "text", text }] });
const base = () => [msg("s0", "system", "STATIC"), msg("s1", "system", "RUN CONTEXT"), msg("u1", "user", "work"), msg("t1", "tool", "x".repeat(400))];

test("the first call of a run is 'first'; appending messages is a healthy 'append' with the whole previous request as prefix", () => {
  const probe = new PrefixProbe();
  probe.observe("r", "c1", base(), []);
  probe.observe("r", "c2", [...base(), msg("a2", "assistant", "next")], []);
  const [one, two] = probe.forRun("r");
  assert.equal(one.change, "first");
  assert.equal(two.change, "append");
  assert.equal(two.firstChangedIndex, null);
  assert.equal(two.toolsChanged, false);
});

test("a message whose content changes is 'rewritten', with its index, id, role and the share of the request before it", () => {
  const probe = new PrefixProbe();
  probe.observe("r", "c1", base(), []);
  const next = base(); next[1] = msg("s1", "system", "RUN CONTEXT changed");
  probe.observe("r", "c2", next, []);
  const change = probe.forRun("r")[1];
  assert.equal(change.change, "rewritten");
  assert.equal(change.firstChangedIndex, 1);
  assert.equal(change.firstChangedId, "s1");
  assert.equal(change.firstChangedRole, "system");
  assert.ok(change.prefixShare > 0 && change.prefixShare < 0.3, `only the small first message precedes it, got ${change.prefixShare}`);
});

test("a different message at the same index is 'replaced' (compaction summary, insertion or removal)", () => {
  const probe = new PrefixProbe();
  probe.observe("r", "c1", base(), []);
  probe.observe("r", "c2", [base()[0], base()[1], msg("context-abc", "user", "summary"), base()[3]], []);
  const change = probe.forRun("r")[1];
  assert.equal(change.change, "replaced");
  assert.equal(change.firstChangedId, "context-abc");
  assert.equal(change.firstChangedIndex, 2);
});

test("a changed tool list is reported on its own, even when the messages are a clean append", () => {
  const probe = new PrefixProbe();
  probe.observe("r", "c1", base(), [{ name: "a" }]);
  probe.observe("r", "c2", [...base(), msg("a2", "assistant", "n")], [{ name: "a" }, { name: "b" }]);
  const change = probe.forRun("r")[1];
  assert.equal(change.change, "append");
  assert.equal(change.toolsChanged, true);
});

test("a changed tool list names the tools that appeared or disappeared, or says it was only reordered", () => {
  const names = (...list) => list.map(name => ({ name, inputSchema: {} }));
  const probe = new PrefixProbe();
  probe.observe("r", "c1", base(), names("search", "os_grep", "os_file_read"));
  probe.observe("r", "c2", [...base(), msg("a2", "assistant", "n")], names("search", "os_grep", "os_file_read", "artifact_publish"));
  probe.observe("r", "c3", [...base(), msg("a2", "assistant", "n"), msg("a3", "assistant", "m")], names("search", "os_file_read", "os_grep", "artifact_publish"));
  probe.observe("r", "c4", [...base(), msg("a2", "assistant", "n"), msg("a3", "assistant", "m"), msg("a4", "assistant", "k")], names("search", "os_file_read", "os_grep"));
  const [, added, reordered, removed] = probe.forRun("r");
  assert.deepEqual([added.toolsChanged, [...added.toolsAdded], [...added.toolsRemoved], added.toolsReordered], [true, ["artifact_publish"], [], false]);
  assert.deepEqual([reordered.toolsChanged, [...reordered.toolsAdded], [...reordered.toolsRemoved], reordered.toolsReordered], [true, [], [], true], "same tools, different order also breaks the cache");
  assert.deepEqual([[...removed.toolsAdded], [...removed.toolsRemoved]], [[], ["artifact_publish"]]);
  probe.observe("r", "c5", [...base(), msg("a2", "assistant", "n"), msg("a3", "assistant", "m"), msg("a4", "assistant", "k"), msg("a5", "assistant", "z")], names("search", "os_file_read", "os_grep"));
  assert.deepEqual([probe.forRun("r")[4].toolsChanged, [...probe.forRun("r")[4].toolsAdded]], [false, []], "an unchanged list reports nothing");
});

test("runs are tracked separately and the oldest runs are dropped beyond the cap", () => {
  const probe = new PrefixProbe();
  for (let i = 0; i < 45; i++) probe.observe(`run-${i}`, `c${i}`, base(), []);
  assert.equal(probe.forRun("run-0").length, 0, "oldest run evicted");
  assert.equal(probe.forRun("run-44").length, 1);
  probe.observe("run-44", "c-next", base(), []);
  assert.equal(probe.forRun("run-44").length, 2);
  assert.equal(probe.forRun("run-43").length, 1, "another run is unaffected");
});

test("an empty or shrinking request does not throw and is reported", () => {
  const probe = new PrefixProbe();
  probe.observe("r", "c1", base(), undefined);
  probe.observe("r", "c2", [], undefined);
  const change = probe.forRun("r")[1];
  assert.equal(change.messages, 0);
  assert.equal(change.change, "replaced");
});

test("a tool whose definition changes under the same name is named in toolsModified; a rewrite reports the message size before and after", () => {
  const probe = new PrefixProbe();
  const tools = (description) => [{ name: "os_file_read", description: "read" }, { name: "viper_status", description }];
  probe.observe("r", "c1", base(), tools("status v1"));
  probe.observe("r", "c2", [...base(), msg("a2", "assistant", "next")], tools("status v2"));
  const toolsBreak = probe.forRun("r").at(-1);
  assert.equal(toolsBreak.toolsChanged, true);
  assert.deepEqual(toolsBreak.toolsModified, ["viper_status"]);
  assert.deepEqual(toolsBreak.toolsAdded, []);
  const rewritten = base(); rewritten[3] = msg("t1", "tool", "x".repeat(400) + " [note]");
  probe.observe("r", "c3", rewritten, tools("status v2"));
  const change = probe.forRun("r").at(-1);
  assert.equal(change.change, "rewritten");
  assert.ok(change.changedSize.after > change.changedSize.before);
});
