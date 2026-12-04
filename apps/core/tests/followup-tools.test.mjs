// MCP surface of scheduled follow-ups: scope from the credential, errors as tool errors, policy and pinning.
import assert from "node:assert/strict";
import test from "node:test";
import { registerFollowupTools, FOLLOWUP_TOOL_NAMES, FOLLOWUP_AUTO_TOOLS, FOLLOWUP_APPROVAL_TOOLS } from "../src/followups/mcp.ts";
import { FollowupError } from "../src/followups/store.ts";
import { CORE_PINNED_TOOLS } from "../src/config/core-tools.ts";
import { decideProTool } from "../src/runtime/tool-policy.ts";

const scope = { actorId: "actor-1", appId: "viper-pro", tenantId: undefined };
function fakeServer() {
  const tools = new Map();
  return { tools, registerTool: (name, config, handler) => tools.set(name, { config, handler }) };
}
function fakeStore() {
  const calls = [];
  return { calls, schedules: { list: async () => [] },
    create: async (s, input) => { calls.push(["create", s, input]); if (input.prompt === "boom") throw new FollowupError("chain", "chain limit"); return { id: "f1", status: "pending" }; },
    list: async (s, limit) => { calls.push(["list", s, limit]); return []; },
    cancel: async (s, id) => { calls.push(["cancel", s, id]); return { id, status: "cancelled" }; } };
}

test("follow-up tools and the delete alias use the scope of the credential", async () => {
  const server = fakeServer(), store = fakeStore();
  registerFollowupTools(server, store, scope);
  assert.deepEqual([...server.tools.keys()].sort(), [...FOLLOWUP_TOOL_NAMES].sort());
  const created = await server.tools.get("schedule_followup").handler({ prompt: "ukur cache", delayMinutes: 2 });
  assert.equal(created.structuredContent.data.id, "f1");
  assert.equal(store.calls[0][1], scope);
  await server.tools.get("schedule_list").handler({ limit: 5 });
  await server.tools.get("schedule_cancel").handler({ id: "f1" });
  await server.tools.get("schedule_delete").handler({ id: "f1" });
  assert.deepEqual(store.calls.map(call => [call[0], call[1]]), [["create", scope], ["list", scope], ["cancel", scope], ["cancel", scope]]);
  assert.equal(server.tools.get("schedule_list").config.annotations.readOnlyHint, true);
});

test("store errors become tool errors with a code; without a scope the tools fail closed", async () => {
  const server = fakeServer(), store = fakeStore();
  registerFollowupTools(server, store, scope);
  const failed = await server.tools.get("schedule_followup").handler({ prompt: "boom" });
  assert.equal(failed.isError, true);
  assert.equal(failed.structuredContent.error.code, "chain");
  const closed = fakeServer();
  registerFollowupTools(closed, store, undefined);
  const result = await closed.tools.get("schedule_list").handler({ limit: 5 });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, "unavailable");
});

test("schema rejects unknown or oversized arguments", () => {
  const server = fakeServer();
  registerFollowupTools(server, fakeStore(), scope);
  const schema = server.tools.get("schedule_followup").config.inputSchema;
  assert.equal(schema.safeParse({ prompt: "x", delayMinutes: 5 }).success, true);
  assert.equal(schema.safeParse({ prompt: "x", scope: "other" }).success, false, "strict: no scope argument");
  assert.equal(schema.safeParse({ prompt: "x".repeat(4001) }).success, false);
  assert.equal(schema.safeParse({ prompt: "x", delayMinutes: 99999 }).success, false);
});

test("policy requires approval for activating schedules even outside safe mode", () => {
  const config = { safeMode: true, requireDocker: false, workspacePython: { installPolicy: "ask" } };
  for (const name of FOLLOWUP_AUTO_TOOLS) assert.equal(decideProTool(config, new Set(), name), "execute", name);
  for (const name of FOLLOWUP_APPROVAL_TOOLS) {
    assert.equal(decideProTool(config, new Set(), name), "requires_approval", name);
    assert.equal(decideProTool({ ...config, safeMode: false }, new Set(), name), "requires_approval", name);
  }
  assert.ok(CORE_PINNED_TOOLS.includes("schedule_followup"));
});
