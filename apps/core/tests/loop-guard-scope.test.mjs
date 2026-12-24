import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startOsMcpHttpServer } from "../src/server/os-mcp-server.ts";
import { detectThrashing } from "../src/runtime/thrashing-guard.ts";
import { checkToolLoop, loopScope, resetToolLoopGuard } from "../src/tools/os/registry/loop-guard.ts";

test("identical calls are counted per run, and a blocked one says so", async () => {
  const workspace = await mkdtemp(path.resolve("artifacts/loop-scope-"));
  const host = await startOsMcpHttpServer(0, "127.0.0.1", { workspaceRoot: workspace });
  const client = new Client({ name: "loop-scope", version: "1" });
  const list = runId => client.callTool({ name: "os_directory_list", arguments: { path: "." }, ...(runId ? { _meta: { "viper/runId": runId } } : {}) });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(host.url), { requestInit: { headers: { authorization: `Bearer ${host.accessToken}` } } }));
    assert.equal((await list("run-a")).isError, false);
    assert.equal((await list("run-a")).isError, false);
    assert.equal((await list("run-b")).isError, false, "another run has its own history");
    assert.equal((await list()).isError, false, "a client without a run id has its own history");
    const blocked = await list("run-a");
    assert.equal(blocked.isError, true);
    const text = JSON.stringify(blocked);
    assert.match(text, /DUPLICATE_CALL/);
    assert.doesNotMatch(text, /INVALID_ARGUMENTS/);
  } finally {
    await client.close(); await host.close(); await rm(workspace, { recursive: true, force: true });
  }
});

test("scopes separate workspace and run without ambiguity, and old ones are dropped", () => {
  resetToolLoopGuard();
  assert.notEqual(loopScope("a", "b"), loopScope("a", "c"));
  assert.notEqual(loopScope("a", undefined), loopScope(undefined, "a"));
  const call = scope => checkToolLoop(scope, "os_shell_exec", { command: "x" });
  call("old"); call("old");
  assert.throws(() => call("old"), /Duplicate tool call blocked/);
  for (let i = 0; i < 500; i++) call(`run-${i}`);
  assert.doesNotThrow(() => call("old"));
  resetToolLoopGuard();
});

test("compacted arguments are not mistaken for identical calls; real repeats still alert", () => {
  const steps = args => [1, 2, 3, 4].map(index => ({ callIndex: index, msgIndex: index, text: "ok", logicalOk: true,
    call: { id: `tc-${index}`, name: "os__os_shell_exec", arguments: args },
    result: { role: "tool", toolCallId: `tc-${index}`, content: "ok" } }));
  assert.equal(detectThrashing(steps({ _compacted: true })), undefined);
  assert.match(detectThrashing(steps({ command: "same" })) ?? "", /identical arguments/);
});

test("the packed engine really delivers the run id: ten chats may run the same call, one chat may not loop", async () => {
  // Deep imports on purpose: this pins the _meta key shared by the engine artifact and this server.
  const { connectMcp } = await import("../node_modules/viper-engine/dist/adapters/mcp/client/connect.js");
  const { scopeFromAuthenticatedIdentity } = await import("../node_modules/viper-engine/dist/contracts/identity/scope.js");
  const workspace = await mkdtemp(path.resolve("artifacts/loop-engine-"));
  const host = await startOsMcpHttpServer(0, "127.0.0.1", { workspaceRoot: workspace });
  const owner = { scope: scopeFromAuthenticatedIdentity({ actorId: "actor", appId: "app" }), connection: { id: "connection", serverId: "server" } };
  const outcomes = async (forwardRunId, runIds) => {
    const mcp = await connectMcp(owner, { kind: "streamable_http", url: host.url, headers: { authorization: `Bearer ${host.accessToken}` }, forwardRunId },
      { clock: { now: () => Date.now() }, connectTimeoutMs: 10_000, requestTimeoutMs: 10_000 });
    try {
      const tool = (await mcp.catalog.all()).find(item => item.ref.name === "os_directory_list").ref;
      const results = [];
      for (const [index, runId] of runIds.entries()) {
        results.push(await mcp.gateway.callTool({ ...owner, runId, toolCallId: `call-${index}`, tool, arguments: { path: "." } }));
      }
      return results;
    } finally { await mcp.session.close(); }
  };
  const chats = Array.from({ length: 10 }, (_, index) => `run-${index}`);
  try {
    assert.equal((await outcomes(true, chats)).filter(result => result.status === "success").length, 10);
    const looping = await outcomes(true, ["same", "same", "same"]);
    assert.deepEqual(looping.map(result => result.status === "success"), [true, true, false]);
    assert.match(JSON.stringify(looping[2]), /DUPLICATE_CALL/);
    // Without the opt-in the old behaviour is visible: separate chats are counted together.
    assert.equal((await outcomes(false, chats)).filter(result => result.status === "success").length, 2);
  } finally { await host.close(); await rm(workspace, { recursive: true, force: true }); }
});
