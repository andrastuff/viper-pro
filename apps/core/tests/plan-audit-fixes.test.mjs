import test from "node:test";
import assert from "node:assert/strict";
import { applySmartContext } from "../src/runtime/smart-context.js";
import { clearVerified, isTrackableCodeFile } from "../src/runtime/supersede.js";
import { DirtyFileTracker } from "../src/tools/os/dirty-files.js";

function step(i, name, args, output) {
  return [
    { id: `a${i}`, role: "assistant", content: [], toolCalls: [{ id: `c${i}`, name, arguments: args }] },
    { id: `t${i}`, role: "tool", toolCallId: `c${i}`, outcome: "success", content: [{ type: "text", text: output }] },
  ];
}
const notes = (messages) => applySmartContext(messages).messages.filter(m => m.role === "tool")
  .map(m => m.content.map(b => b.text).join("")).filter(t => t.includes("[READ LOOP]"));

test("read loop: identical reads of a display-truncated file are detected although each result names a new overflow file", () => {
  const content = "const big = 1;\n".repeat(400);
  const read = (i) => step(i, "os_file_read", { path: "src/big.ts", maxBytes: 65536 },
    JSON.stringify({ path: "src/big.ts", startLine: 1, endLine: 400, content,
      fullOutputPath: `.viper/tmp/mcp-output-17000000${i}-${i}a2b-uuid.txt` }));
  assert.ok(notes([...read(0), ...read(1), ...read(2), ...read(3)]).length > 0);
});

test("read loop: after a real loop, fresh sequential slices are not reported as the same part", () => {
  const chunk = (from, to) => JSON.stringify({ path: "audit.txt", startLine: from, endLine: to, content: `L${from}..${to}` });
  const read = (i, from, to) => step(i, "os_file_read", { path: "audit.txt", startLine: from, endLine: to }, chunk(from, to));
  const messages = [...read(0, 1, 100), ...read(1, 1, 100), ...read(2, 1, 100), ...read(3, 101, 200), ...read(4, 201, 300)];
  const out = applySmartContext(messages).messages.filter(m => m.role === "tool").map(m => m.content.map(b => b.text).join(""));
  assert.ok(out[2].includes("[READ LOOP]"), "the third identical read is the loop");
  assert.ok(!out[3].includes("[READ LOOP]") && !out[4].includes("[READ LOOP]"), "new ranges are not part of it");
});

test("read loop: continuing within a long line is distinct from repeating one page", () => {
  const read = (i, column) => step(i, "os_file_read", { path: "long.txt", startLine: 1, startColumn: column },
    JSON.stringify({ path: "long.txt", startLine: 1, endLine: 1, content: "page", sha256: "same-revision" }));
  assert.equal(notes([...read(0, 1), ...read(1, 100), ...read(2, 200)]).length, 0);
  assert.equal(notes([...read(0, 100), ...read(1, 100), ...read(2, 100)]).length, 1);
});

test("read loop: the same conversation_read message re-read 3x is flagged; paging offsets and other messages are not", () => {
  const history = (i, args, text = "same archived message") => step(i, "os__conversation_read", { conversationId: "conv-1", ...args }, text);
  const same = [0, 1, 2].flatMap(i => history(i, { messageId: "m1" }));
  const flagged = notes(same);
  assert.equal(flagged.length, 1);
  assert.ok(flagged[0].includes("conversation_read") && !flagged[0].includes("conv-1#"), "steering text names the tool, not the internal key");
  const paged = [0, 1, 2].flatMap(i => history(i, { messageId: "m1", offset: i * 1800 }, `part ${i}`));
  assert.equal(notes(paged).length, 0, "nextOffset paging is new content");
  const different = [0, 1, 2].flatMap(i => history(i, { messageId: `m${i}` }));
  assert.equal(notes(different).length, 0);
  const growingLatest = [0, 1, 2].flatMap(i => history(i, {}, `latest page with ${i} new messages`));
  assert.equal(notes(growingLatest).length, 0, "a latest page that changed is not a loop");
});

test("dirty guard: artifact folders are ignored only at the workspace root; Viper worktrees and absolute paths stay tracked", () => {
  for (const tracked of ["src/output/render.ts", "apps/x/tmp/util.py", "src/artifacts/a.ts", ".viper/worktrees/abc123/src/a.ts", "package.json"]) {
    assert.equal(isTrackableCodeFile(tracked), true, tracked);
  }
  for (const ignored of ["output/report.py", "tmp/x.ts", ".viper/tmp/x.ts", "artifacts/a.js", "web/node_modules/pkg/index.js",
    "projects/ssh-check/findings-host.json", "projects/ssh-check/output/build.py", ".viper/worktrees/abc123/output/x.ts", "data/report.json"]) {
    assert.equal(isTrackableCodeFile(ignored), false, ignored);
  }
  assert.equal(isTrackableCodeFile("/tmp/ws/src/a.ts", "/tmp/ws"), true, "a workspace under /tmp is still code");
  assert.equal(isTrackableCodeFile("/tmp/ws/output/a.ts", "/tmp/ws"), false);
});

test("dirty guard: unverified files stay listed during a long task and expire only after the workspace is idle", () => {
  const tracker = new DirtyFileTracker(); const root = process.cwd(); const minute = 60_000;
  tracker.recordModified(root, "src/first.ts", 0);
  tracker.recordModified(root, "src/second.ts", 25 * minute);
  assert.deepEqual(tracker.listDirty(root, 50 * minute).sort(), ["src/first.ts", "src/second.ts"], "45 min after the first edit, still active");
  assert.deepEqual(tracker.listDirty(root, 60 * minute), [], "35 min idle: leftovers of an old session expire");
});

test("dirty guard: a language-specific check verifies only files of its language", () => {
  const check = (command) => ({ call: { name: "os_shell_exec", arguments: { command } }, logicalOk: true });
  const dirty = new Set(["src/a.ts", "tools/b.py"]);
  clearVerified(dirty, check("python -m py_compile tools/b.py"));
  assert.deepEqual([...dirty], ["src/a.ts"]);
  clearVerified(dirty, check("npm run typecheck"));
  assert.deepEqual([...dirty], []);
});

test("prompt topic patterns keep their word boundaries (no control characters from a mangled word boundary)", async () => {
  const { PROMPT_TOPICS } = await import("../src/runtime/instruction-topics.js");
  for (const topic of PROMPT_TOPICS) assert.ok(!/[\x00-\x08]/.test(topic.words.source), topic.id);
  const match = (id, text) => PROMPT_TOPICS.find(t => t.id === id).words.test(text);
  assert.ok(match("telegram", "cek status bot saya"));
  assert.ok(match("browsing", "buka url ini"));
  assert.ok(!match("browsing", "curly braces"), "url only as a word");
});
