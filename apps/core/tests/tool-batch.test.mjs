import assert from "node:assert/strict";
import test from "node:test";
import { runToolBatch } from "../src/tools/code-mode.ts";

const handlers = {
  one: async () => ({ v: 1 }),
  add: async (a) => ({ v: Number(a.x) + Number(a.y) }),
  boom: async () => { throw new Error("tool exploded"); },
  weird: async () => { throw "string"; },
};

test("batch: $ref chaining by id and by index, with defaults for ids", async () => {
  const out = await runToolBatch([{ tool: "one" }, { id: "b", tool: "add", args: { x: "$ref:0.v", y: 10 } }, { tool: "add", args: { x: "$ref:b.v", y: "$ref:1.v", nested: [{ z: "$ref:0.v" }] } }], handlers);
  assert.equal(out.ok, true);
  assert.deepEqual(out.results, [{ id: "0", tool: "one", ok: true, data: { v: 1 } }, { id: "b", tool: "add", ok: true, data: { v: 11 } }, { id: "2", tool: "add", ok: true, data: { v: 22 } }]);
});

test("batch: a failing or unknown step stops the batch unless continueOnError; later steps still see undefined for failed ones", async () => {
  const stop = await runToolBatch([{ tool: "one" }, { tool: "boom" }, { tool: "one" }], handlers);
  assert.equal(stop.ok, false);
  assert.deepEqual(stop.results, [{ id: "0", tool: "one", ok: true, data: { v: 1 } }, { id: "1", tool: "boom", ok: false, error: "tool exploded" }]);

  const unknown = await runToolBatch([{ tool: "nope" }, { tool: "one" }], handlers);
  assert.deepEqual([unknown.ok, unknown.results.length, unknown.results[0].error], [false, 1, "Unknown tool: nope"]);

  const carry = await runToolBatch([
    { tool: "boom", continueOnError: true }, { tool: "nope", continueOnError: true }, { tool: "weird", continueOnError: true },
    { id: "after", tool: "add", args: { x: "$ref:0.v", y: 5 }, continueOnError: true }, { tool: "one" }], handlers);
  assert.equal(carry.ok, true);
  assert.deepEqual(carry.results.map((r) => [r.id, r.ok, r.error]), [["0", false, "tool exploded"], ["1", false, "Unknown tool: nope"], ["2", false, "Tool execution failed"], ["after", true, undefined], ["4", true, undefined]]);
  assert.deepEqual(carry.results[3].data, { v: NaN }, "a reference to a failed step resolves to undefined (Number(undefined) + 5 = NaN)");
  await assert.rejects(runToolBatch(Array.from({ length: 21 }, () => ({ tool: "one" })), handlers), /exceeds maximum/);
});
