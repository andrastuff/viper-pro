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

test("masking (opt-in) never drops code the model read: all 16 files stay readable, shell noise is still masked", () => {
  const messages = [...readLoopRun(64), ...step(900, "os_shell_exec", { command: "ls" }, "line\n".repeat(400)), ...readLoopRun(8).map((m) => ({ ...m, id: `x${m.id}` }))];
  const masked = tools(applySmartContext(messages, { observationMasking: true }).messages);
  assert.equal(readable(masked), 16, "every file still has a full copy in context");
  assert.ok(!masked.some((t) => t === "line\n".repeat(400)), "the old large shell output is masked");
});

test("supersede replaces only a re-read of the SAME range; another range of the file stays", () => {
  const a1 = file("src/a.ts", 1), a50 = file("src/a.ts", 50);
  const messages = [
    ...step(0, "os_file_read", { path: "src/a.ts", startLine: 1 }, a1),
    ...step(1, "os_file_read", { path: "src/a.ts", startLine: 50 }, a50),
    ...step(2, "os_file_read", { path: "src/a.ts", startLine: 1 }, a1),
    ...Array.from({ length: 8 }, (_, k) => step(10 + k, "os_grep", { pattern: `p${k}` }, "m".repeat(50))).flat(),
  ];
  const out = tools(applySmartContext(messages, { observationMasking: true }).messages);
  assert.match(out[0], /Superseded/);
  assert.equal(out[1], a50, "lines 50+ are not erased by a read of lines 1+");
  assert.ok(out[2].startsWith(a1), "newest copy intact (a read-loop note may follow it)");
});

test("read loop: a file re-read 3x without edits gets a permanent steering note; an edit resets the count", () => {
  const messages = readLoopRun(48);
  const out = tools(applySmartContext(messages, { observationMasking: false }).messages);
  const notes = out.filter((t) => t.includes("[READ LOOP]"));
  assert.ok(notes.length >= 16, `each looping file is flagged (${notes.length})`);
  assert.match(notes[0], /dibaca 3x tanpa diubah/);
  const edited = [
    ...step(0, "os_file_read", { path: "b.ts" }, "x"), ...step(1, "os_file_read", { path: "b.ts", startLine: 5 }, "y"),
    ...step(2, "os_file_edit", { path: "b.ts" }, "ok"), ...step(3, "os_file_read", { path: "b.ts" }, "z"),
  ];
  assert.ok(!tools(applySmartContext(edited, { observationMasking: false }).messages).some((t) => t.includes("[READ LOOP]")));
  // cache-safety: the note on a step never changes when history grows
  const short = applySmartContext(messages.slice(0, 40), { observationMasking: false }).messages;
  assert.deepEqual(short, applySmartContext(messages, { observationMasking: false }).messages.slice(0, 40));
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
