import assert from "node:assert/strict";
import test from "node:test";
import { startToolRpcServer } from "../src/python/rpc-bridge.ts";

test("tool RPC bridge: token, route, unknown tool, handler result and errors, body limit", async () => {
  const handlers = { echo: async (args) => ({ got: args }), boom: async () => { throw new Error("handler failed"); }, weird: async () => { throw "not an Error"; } };
  const rpc = await startToolRpcServer(handlers);
  const call = (body, { token = rpc.token, method = "POST", url = rpc.url } = {}) =>
    fetch(url, { method, headers: { "x-viper-rpc-token": token ?? "", "content-type": "application/json" }, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) });
  try {
    assert.match(rpc.url, /^http:\/\/127\.0\.0\.1:\d+\/call$/);
    let r = await call({ tool: "echo" }, { token: "wrong" }); assert.equal(r.status, 401); assert.deepEqual(await r.json(), { ok: false, error: "unauthorized" });
    r = await call({ tool: "echo" }, { token: "" }); assert.equal(r.status, 401);
    r = await call({}, { method: "GET" }); assert.equal(r.status, 404); assert.deepEqual(await r.json(), { ok: false, error: "not_found" });
    r = await call({ tool: "echo" }, { url: rpc.url.replace("/call", "/other") }); assert.equal(r.status, 404);

    r = await call({ tool: "echo", args: { a: 1 } }); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true, data: { got: { a: 1 } } });
    r = await call({ tool: "  echo  " }); assert.deepEqual(await r.json(), { ok: true, data: { got: {} } }, "tool name is trimmed; args default to {}");
    r = await call(""); assert.equal(r.status, 404); assert.deepEqual(await r.json(), { ok: false, error: "unknown_tool:" }, "empty body is {}");
    r = await call({ tool: "nope" }); assert.equal(r.status, 404); assert.deepEqual(await r.json(), { ok: false, error: "unknown_tool:nope" });
    for (const inherited of ["toString", "constructor", "hasOwnProperty", "__proto__"]) {
      r = await call({ tool: inherited }); assert.equal(r.status, 404, inherited); assert.deepEqual(await r.json(), { ok: false, error: `unknown_tool:${inherited}` }, "inherited object members are not tools");
    }
    r = await call({ tool: "boom" }); assert.equal(r.status, 500); assert.deepEqual(await r.json(), { ok: false, error: "handler failed" });
    r = await call({ tool: "weird" }); assert.deepEqual(await r.json(), { ok: false, error: "rpc_failed" });
    r = await call("{not json"); assert.equal(r.status, 500);

    r = await call("x".repeat(1024 * 1024 + 10)); assert.equal(r.status, 413); assert.deepEqual(await r.json(), { ok: false, error: "payload_too_large" });
  } finally { await rpc.close(); }
});

test("code mode: inherited object members are not tools, in batches and in the JS sandbox", async () => {
  const { runToolBatch, runJsCodeMode } = await import("../src/tools/code-mode.ts");
  let ran = 0;
  const handlers = { real: async () => { ran++; return { v: 1 }; } };
  const batch = await runToolBatch([{ id: "a", tool: "constructor" }], handlers);
  assert.equal(batch.ok, false);
  assert.match(JSON.stringify(batch), /Unknown tool|unknown/i);
  const js = await runJsCodeMode(`return await callTool("toString");`, handlers);
  assert.equal(js.ok, false); assert.match(js.error, /Unknown tool: toString/);
  const fine = await runJsCodeMode(`return (await callTool("real")).v;`, handlers);
  assert.deepEqual([fine.ok, fine.result, ran], [true, 1, 1]);
});
