import test from "node:test";
import assert from "node:assert/strict";
import { applySmartContext, projectRepeatedObservations } from "../src/runtime/smart-context.js";
import { observationDedupeEnabled } from "../src/runtime/observation-dedupe.js";

const body = (label) => JSON.stringify({ path: label, sha256: "a".repeat(64), content: `// ${label}\n` + "const x = 1;\n".repeat(400) });
function step(i, name, args, output, outcome = "success") {
  return [
    { id: `a${i}`, role: "assistant", content: [], toolCalls: [{ id: `c${i}`, name, arguments: args }] },
    { id: `t${i}`, role: "tool", toolCallId: `c${i}`, outcome, content: [{ type: "text", text: output }] },
  ];
}
const tools = (messages) => messages.filter((m) => m.role === "tool").map((m) => m.content[0].text);

function history() {
  const a = body("src/a.ts"), b = body("src/b.ts");
  return [
    ...step(0, "os__os_file_read", { path: "src/a.ts" }, a),
    ...step(1, "os__os_file_read", { path: "src/b.ts" }, b),
    ...step(2, "os__os_file_read", { path: "src/a.ts" }, a),          // exact repeat of #1
    ...step(3, "os__os_file_read", { path: "src/a.ts", startLine: 1 }, a), // same text, other args: still a repeat
    ...step(4, "os__os_file_read", { path: "src/a.ts" }, body("src/a.ts changed")), // changed content: new information
    ...step(5, "os__os_file_read", { path: "src/b.ts" }, b),          // repeat of #2
    ...step(6, "os__os_file_read", { path: "tiny.txt" }, "short"),    // under the size floor: untouched
    ...step(7, "os_shell_exec", { command: "npm test" }, "ok ".repeat(300)),
    ...step(8, "os_shell_exec", { command: "npm test" }, "ok ".repeat(300)), // executions are never de-duplicated
  ];
}

test("exact repeats of read-only observations point to the first copy; everything else is untouched", () => {
  const messages = history();
  const out = tools(applySmartContext(messages).messages), orig = tools(messages);
  assert.deepEqual(out.map((t, i) => t === orig[i]), [true, true, false, false, true, false, true, true, true]);
  assert.match(out[2], /identik dengan langkah #1 \(pembacaan ke-2/);
  assert.match(out[3], /identik dengan langkah #1 \(pembacaan ke-3/);
  assert.match(out[5], /identik dengan langkah #2 \(pembacaan ke-2/);
  assert.match(out[2], /jangan baca ulang/);
  assert.ok(out[2].length < orig[2].length / 5, "the pointer is far smaller than the copy it replaces");
});

test("cache-safe: a result never depends on what comes after it (prefix of a longer history is unchanged)", () => {
  const messages = history();
  const full = applySmartContext(messages).messages;
  for (let n = 2; n <= messages.length; n += 2) {
    const partial = applySmartContext(messages.slice(0, n)).messages;
    assert.deepEqual(partial, full.slice(0, n), `first ${n} messages must be identical to the same part of the full result`);
  }
});

test("dedupe is switchable and failures retain their evidence", () => {
  assert.equal(observationDedupeEnabled({ VIPER_DEDUPE_OBSERVATIONS: "off" }), false);
  assert.equal(observationDedupeEnabled({}), true);
  const failed = [...step(0, "os_grep", { pattern: "x" }, "e".repeat(600), "error"), ...step(1, "os_grep", { pattern: "x" }, "e".repeat(600), "error")];
  assert.deepEqual(tools(applySmartContext(failed).messages), tools(failed), "a repeated failure is evidence, not a duplicate");
});

test("similar text, different block structure, unknown outcomes, and external namespaces are retained", () => {
  const repeated = body("src/a.ts");
  const input = [
    ...step(0, "os_file_read", {}, repeated),
    ...step(1, "os_file_read", {}, repeated, "unknown"),
    ...step(2, "os_file_read", {}, repeated),
    ...step(3, "outside__os_file_read", {}, repeated),
    ...step(4, "outside__os_file_read", {}, repeated),
  ];
  input[5].content = [{ type: "json", data: JSON.parse(repeated) }];
  const output = applySmartContext(input).messages;
  for (const index of [1, 3, 5, 7, 9]) assert.deepEqual(output[index].content[0], input[index].content[0]);
});

test("early fitting keeps original evidence for loop guards and does not dedupe compacted excerpts", () => {
  const result = body("src/main.ts");
  const excerpt = "[Tool output compacted (9000 bytes omitted)]\nKey facts:\n" + "Context line. ".repeat(45);
  const input = [
    ...step(0, "os_file_read", { path: "src/main.ts" }, result),
    ...step(1, "os_file_read", { path: "src/main.ts" }, result),
    ...step(2, "os_file_read", { path: "src/main.ts" }, result),
    ...step(3, "os_grep", { pattern: "fixture" }, excerpt),
    ...step(4, "os_grep", { pattern: "fixture" }, excerpt),
  ];
  const projected = projectRepeatedObservations(input);
  assert.equal(projected[1], input[1]);
  assert.match(projected[3].content[0].text, /identik dengan langkah #1/);
  assert.deepEqual(projected.slice(6), input.slice(6));
  const smart = applySmartContext(projected);
  assert.equal(smart.analysis.steps[1].result, input[3]);
  assert.equal(smart.analysis.steps[2].text, result);
  assert.match(smart.messages[3].content[0].text, /identik dengan langkah #1/);
});
