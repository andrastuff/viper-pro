import test from "node:test";
import { setOptimizationSettings } from "../src/runtime/optimization-settings.js";
import assert from "node:assert/strict";
import { applySmartContext } from "../src/runtime/smart-context.js";

function pair(i, output) {
  return [
    { id: `a${i}`, role: "assistant", content: [], toolCalls: [{ id: `c${i}`, name: "sandbox_exec", arguments: { command: `check-${i}` } }] },
    { id: `t${i}`, role: "tool", toolCallId: `c${i}`, outcome: "success", content: [{ type: "text", text: output }] },
  ];
}
const text = m => m.filter(x => x.role === "tool").map(x => x.content[0].text);

test("an old persisted masking setting cannot erase unique evidence", () => {
  const messages = Array.from({ length: 12 }, (_, i) => pair(i, `evidence-${i} ` + "x".repeat(2500))).flat();
  assert.equal(setOptimizationSettings({ observationMasking: true }).observationMasking, false);
  assert.deepEqual(text(applySmartContext(messages).messages), text(messages));
});
