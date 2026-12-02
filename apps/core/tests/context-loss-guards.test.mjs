import test from "node:test";
import assert from "node:assert/strict";
import { applySmartContext } from "../src/runtime/smart-context.js";
import { compressShellOutput } from "../src/tools/os/shell.js";

function step(i, name, args, output, outcome = "success") {
  return [
    { id: `a${i}`, role: "assistant", content: [], toolCalls: [{ id: `c${i}`, name, arguments: args }] },
    { id: `t${i}`, role: "tool", toolCallId: `c${i}`, outcome, content: [{ type: "text", text: output }] },
  ];
}
const tools = (messages) => messages.filter((m) => m.role === "tool").map((m) => m.content.map((b) => b.text).join(""));
const file = (p, from = 1) => JSON.stringify({ path: p, startLine: from, content: `// ${p}@${from}\n` + "const value = compute();\n".repeat(120) });

// The shape of the 2026-11-29 run: 16 files read again and again, interleaved, with varying line ranges, no edits.
function readLoopRun(n = 120) {
  const out = [];
  for (let i = 0; i < n; i++) { const f = `src/f${i % 16}.ts`, from = [1, 1, 50][i % 3]; out.push(...step(i, "os__os_file_read", { path: f, startLine: from }, file(f, from))); }
  return out;
}
const readable = (texts) => new Set(texts.flatMap((t) => [...t.matchAll(/\/\/ (src\/f\d+\.ts)@/g)].map((m) => m[1]))).size;

test("all unique old file reads and shell evidence remain available", () => {
  const messages = [...readLoopRun(64), ...step(900, "os_shell_exec", { command: "ls" }, "line\n".repeat(400)), ...readLoopRun(8).map((m) => ({ ...m, id: `x${m.id}` }))];
  const masked = tools(applySmartContext(messages).messages);
  assert.equal(readable(masked), 16, "every file still has a full copy in context");
  assert.ok(masked.some((t) => t === "line\n".repeat(400)), "the old shell output remains available");
});

test("exact deduplication keeps both unique ranges and points to the first copy", () => {
  const a1 = file("src/a.ts", 1), a50 = file("src/a.ts", 50);
  const messages = [
    ...step(0, "os_file_read", { path: "src/a.ts", startLine: 1 }, a1),
    ...step(1, "os_file_read", { path: "src/a.ts", startLine: 50 }, a50),
    ...step(2, "os_file_read", { path: "src/a.ts", startLine: 1 }, a1),
    ...Array.from({ length: 8 }, (_, k) => step(10 + k, "os_grep", { pattern: `p${k}` }, "m".repeat(50))).flat(),
  ];
  const out = tools(applySmartContext(messages).messages);
  assert.equal(out[0], a1);
  assert.equal(out[1], a50, "lines 50+ are not erased by a read of lines 1+");
  assert.match(out[2], /identik dengan langkah #1/);
});

test("read loop: a file re-read 3x without edits gets a permanent steering note; an edit resets the count", () => {
  const messages = readLoopRun(48);
  const out = tools(applySmartContext(messages).messages);
  const notes = out.filter((t) => t.includes("[READ LOOP]"));
  assert.ok(notes.length >= 16, `each looping file is flagged (${notes.length})`);
  assert.match(notes[0], /dibaca 3x tanpa diubah/);
  const edited = [
    ...step(0, "os_file_read", { path: "b.ts" }, "x"), ...step(1, "os_file_read", { path: "b.ts", startLine: 5 }, "y"),
    ...step(2, "os_file_edit", { path: "b.ts" }, "ok"), ...step(3, "os_file_read", { path: "b.ts" }, "z"),
  ];
  assert.ok(!tools(applySmartContext(edited).messages).some((t) => t.includes("[READ LOOP]")));
  // cache-safety: the note on a step never changes when history grows
  const short = applySmartContext(messages.slice(0, 40)).messages;
  assert.deepEqual(short, applySmartContext(messages).messages.slice(0, 40));
});

test("read loop: sequential non-overlapping ranges on large files never trigger false warnings, while repeated identical slices do", () => {
  const chunk = (from, to) => JSON.stringify({ path: "audit.txt", startLine: from, endLine: to, content: `L${from}..${to}` });
  const paged = [
    ...step(0, "os_file_read", { path: "audit.txt", startLine: 1, endLine: 100 }, chunk(1, 100)),
    ...step(1, "os_file_read", { path: "audit.txt", startLine: 101, endLine: 200 }, chunk(101, 200)),
    ...step(2, "os_file_read", { path: "audit.txt", startLine: 201, endLine: 300 }, chunk(201, 300)),
    ...step(3, "os_file_read", { path: "audit.txt", startLine: 301, endLine: 400 }, chunk(301, 400)),
  ];
  assert.ok(!tools(applySmartContext(paged).messages).some(t => t.includes("[READ LOOP]")));

  const repeated = [
    ...step(0, "os_file_read", { path: "audit.txt", startLine: 1, endLine: 100 }, chunk(1, 100)),
    ...step(1, "os_file_read", { path: "audit.txt", startLine: 1, endLine: 100 }, chunk(1, 100)),
    ...step(2, "os_file_read", { path: "audit.txt", startLine: 1, endLine: 100 }, chunk(1, 100)),
  ];
  assert.ok(tools(applySmartContext(repeated).messages).some(t => t.includes("[READ LOOP]")));

  // Reading the exact same lines of a log file updated externally (different content) must reset the loop counter.
  const updatedLog = [
    ...step(0, "os_file_read", { path: "live.log", startLine: 1, endLine: 50 }, "run-1 ok"),
    ...step(1, "os_shell_exec", { command: "python job.py" }, "ok"),
    ...step(2, "os_file_read", { path: "live.log", startLine: 1, endLine: 50 }, "run-2 updated"),
    ...step(3, "os_shell_exec", { command: "python job.py" }, "ok"),
    ...step(4, "os_file_read", { path: "live.log", startLine: 1, endLine: 50 }, "run-3 fresh"),
  ];
  assert.ok(!tools(applySmartContext(updatedLog).messages).some(t => t.includes("[READ LOOP]")));
});

test("default path (masking off + dedupe) on the loop shape: far smaller than raw, nothing lost", () => {
  const messages = readLoopRun(120);
  const raw = tools(messages).join("").length;
  const out = tools(applySmartContext(messages).messages);
  assert.equal(readable(out), 16);
  assert.ok(out.join("").length < raw * 0.35, `${out.join("").length} vs ${raw}`);
});

test("shell compression keeps every error/warning line and the result line", () => {
  const log = [...Array.from({ length: 60 }, (_, i) => `Downloading pkg-${i} from https://registry.example.org/some/long/path 12%`), "error TS2304: Cannot find name 'x'", "warning: deprecated", ...Array(50).fill("same"), "Done in 3s"].join("\n");
  const out = compressShellOutput(log);
  assert.ok(out.length < log.length);
  for (const keep of ["error TS2304: Cannot find name 'x'", "warning: deprecated", "Done in 3s", "same (x50)"]) assert.ok(out.includes(keep), keep);
});
