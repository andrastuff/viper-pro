import test from "node:test";
import assert from "node:assert/strict";
import { applySmartContext } from "../src/runtime/smart-context.js";

function pair(i, output) {
  return [
    { id: `a${i}`, role: "assistant", content: [], toolCalls: [{ id: `c${i}`, name: "sandbox_exec", arguments: { command: `check-${i}` } }] },
    { id: `t${i}`, role: "tool", toolCallId: `c${i}`, outcome: "success", content: [{ type: "text", text: output }] },
  ];
}
const text = m => m.filter(x => x.role === "tool").map(x => x.content[0].text);

test("synthetic replay: masking saves characters but may lose old evidence", () => {
  const messages = [];
  for (let i = 0; i < 12; i++) messages.push(...pair(i, `evidence-${i} ` + "x".repeat(2500)));
  const off = text(applySmartContext(messages, { observationMasking: false }).messages);
  const on = text(applySmartContext(messages, { observationMasking: true }).messages);
  assert.equal(off.length, 12);
  assert.equal(on.length, 12);
  assert.ok(on.join("").length < off.join("").length);
  assert.deepEqual(on.slice(-4), off.slice(-4));
  assert.ok(off[0].includes("evidence-0"));
  assert.ok(!on[0].includes("evidence-0"), "old evidence can be lost; not a quality benchmark");
  console.log(`synthetic replay tool chars: off=${off.join("").length} on=${on.join("").length}; old evidence lost=true; recent intact=4/4`);
});
