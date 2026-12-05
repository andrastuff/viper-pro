import assert from "node:assert/strict";
import test from "node:test";
import { canonicalMessages } from "../src/runtime/canonical-messages.ts";
import { PrefixProbe } from "../src/runtime/prefix-probe.ts";

test("reordered nested tool arguments and JSON results keep the same prefix after resume", () => {
  const before = [
    { id: "a", role: "assistant", content: [], toolCalls: [{ id: "call", name: "tool", arguments: { long: 1, x: { z: 2, a: 3 } } }] },
    { id: "b", role: "tool", toolCallId: "call", outcome: "success", content: [{ type: "json", data: { result: [{ zz: 2, a: 1 }] } }] },
  ];
  const resumed = [
    { id: "a", role: "assistant", content: [], toolCalls: [{ id: "call", name: "tool", arguments: { x: { a: 3, z: 2 }, long: 1 } }] },
    { id: "b", role: "tool", toolCallId: "call", outcome: "success", content: [{ type: "json", data: { result: [{ a: 1, zz: 2 }] } }] },
  ];
  const probe = new PrefixProbe();
  probe.observe("run", "one", canonicalMessages(before), []);
  probe.observe("run", "two", canonicalMessages([...resumed, { id: "c", role: "user", content: [{ type: "text", text: "next" }] }]), []);
  assert.equal(probe.forRun("run")[1].change, "append");
  assert.deepEqual(before[0].toolCalls[0].arguments, { long: 1, x: { z: 2, a: 3 } });
  assert.deepEqual(canonicalMessages(resumed), canonicalMessages(before));
});
