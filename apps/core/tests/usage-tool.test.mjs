// viper_usage: the agent reads its own token ledger; scope comes from the credential, never from arguments.
import assert from "node:assert/strict";
import test from "node:test";
import { isPinned, pinnedTools, registerUsageTool } from "../src/usage/mcp.ts";

const scope = { actorId: "actor-1", appId: "viper-pro", tenantId: undefined };

function fakeServer() {
  const tools = new Map();
  return { tools, registerTool: (name, config, handler) => tools.set(name, { config, handler }) };
}
const db = (rows) => ({ dialect: "sqlite", queries: [], query: async function (sql, values) { this.queries.push({ sql, values }); return { rows }; } });

test("viper_usage is read-only and returns models plus the most expensive runs", async () => {
  const server = fakeServer(), database = db([{ provider: "anthropic", model: "m", run_id: "run-a", calls: "4", failed: "0", input_tokens: "400000",
    output_tokens: "2000", max_input: "150000", cache_read_tokens: "300000", cache_write_tokens: "0" }]);
  registerUsageTool(server, database, scope);
  const tool = server.tools.get("viper_usage");
  assert.equal(tool.config.annotations.readOnlyHint, true);
  const result = await tool.handler({ days: 3, topRuns: 5 });
  assert.equal(result.isError, undefined);
  const data = result.structuredContent;
  assert.equal(data.kind, "viper_usage_v1");
  assert.equal(data.models[0].inputTokens, 400000);
  assert.equal(data.runs[0].avgInputPerCall, 100000);
  assert.equal(data.runs[0].maxInputPerCall, 150000);
  assert.ok(database.queries.every(({ values }) => values[0] === "actor-1"), "every query is limited to the caller");
});

test("topRuns=0 skips the per-run query; arguments cannot carry a scope", async () => {
  const server = fakeServer(), database = db([]);
  registerUsageTool(server, database, scope);
  const tool = server.tools.get("viper_usage");
  assert.deepEqual((await tool.handler({ days: 1, topRuns: 0 })).structuredContent.runs, []);
  assert.equal(database.queries.length, 1);
  assert.throws(() => tool.config.inputSchema.parse({ days: 1, topRuns: 1, actorId: "someone-else" }), "strict schema rejects extra scope fields");
});

test("runId returns that run's calls only, scoped to the caller", async () => {
  const server = fakeServer(), database = db([{ outcome: "succeeded", started_ms: "1000", ended_ms: "2000", input_tokens: "10", cache_read_tokens: "0", cache_write_tokens: "10" }]);
  registerUsageTool(server, database, scope);
  const result = await server.tools.get("viper_usage").handler({ days: 3, topRuns: 8, runId: "run-a" });
  assert.equal(result.structuredContent.runId, "run-a");
  assert.equal(result.structuredContent.calls.length, 1);
  assert.equal(database.queries.length, 1, "only the per-call query runs");
  assert.deepEqual(database.queries[0].values.slice(0, 3), ["actor-1", "viper-pro", ""]);
});

test("runId merges the prefix probe record of the same call; calls the probe never saw stay plain", async () => {
  const { sharedPrefixProbe } = await import("../src/runtime/prefix-probe.ts");
  sharedPrefixProbe.clear();
  const m = (id, text) => ({ id, role: "system", content: [{ type: "text", text }] });
  sharedPrefixProbe.observe("run-p", "mc-seen", [m("s0", "A")], []);
  sharedPrefixProbe.observe("run-p", "mc-seen-2", [m("s0", "B")], []);
  const server = fakeServer();
  const database = db([
    { id: "mc-seen", outcome: "succeeded", started_ms: "1000", ended_ms: "2000", input_tokens: "10", cache_read_tokens: "0", cache_write_tokens: "10" },
    { id: "mc-seen-2", outcome: "succeeded", started_ms: "3000", ended_ms: "4000", input_tokens: "10", cache_read_tokens: "0", cache_write_tokens: "10" },
    { id: "mc-before-restart", outcome: "succeeded", started_ms: "5000", ended_ms: "6000", input_tokens: "10", cache_read_tokens: "0", cache_write_tokens: "10" },
  ]);
  registerUsageTool(server, database, scope);
  const { calls } = (await server.tools.get("viper_usage").handler({ days: 3, topRuns: 8, runId: "run-p", order: "cost" })).structuredContent;
  assert.equal(calls[0].prefix.change, "first");
  assert.equal(calls[1].prefix.change, "rewritten");
  assert.equal(calls[1].prefix.firstChangedId, "s0");
  assert.equal(calls[2].prefix, undefined);
  sharedPrefixProbe.clear();
});

test("isPinned matches like the engine: exact alias or an alias ending in __name", () => {
  assert.equal(isPinned("os_grep", ["os_grep"]), true);
  assert.equal(isPinned("os__os_grep", ["os_grep"]), true);
  assert.equal(isPinned("os_grep_extra", ["os_grep"]), false);
  assert.equal(isPinned("xos_grep", ["os_grep"]), false, "a mere suffix without the __ separator is not a match");
  assert.equal(isPinned("os_grep", []), false);
});

test("pinnedTools follows VIPER_TOOL_PINNED, else the core default, and needs no other configuration", () => {
  assert.ok(pinnedTools({}).includes("os_file_read"), "core default, with an empty environment (no secrets required)");
  assert.deepEqual([...pinnedTools({ VIPER_TOOL_PINNED: "a, b" })], ["a", "b"]);
});

test("topTools adds tool usage marked pinned or not; without it the output has none", async () => {
  const server = fakeServer();
  const database = db([{ tool_name: "os_file_read", calls: "9", runs: "3", failed: "0", total_runs: "4", provider: "p", model: "m", run_id: "r" },
    { tool_name: "definitely_not_a_real_tool", calls: "2", runs: "1", failed: "0", total_runs: "4" }]);
  registerUsageTool(server, database, scope);
  const tool = server.tools.get("viper_usage");
  const withTools = (await tool.handler({ days: 3, topRuns: 0, topTools: 5, order: "cost" })).structuredContent;
  assert.equal(withTools.toolUsage.totalRuns, 4);
  assert.equal(withTools.toolUsage.tools.find(row => row.tool === "os_file_read").pinned, true, "os_file_read is in the core pinned list");
  assert.equal(withTools.toolUsage.tools.find(row => row.tool === "definitely_not_a_real_tool").pinned, false);
  const without = (await tool.handler({ days: 3, topRuns: 0, topTools: 0, order: "cost" })).structuredContent;
  assert.equal(without.toolUsage, undefined);
});

test("without an engine-issued scope the tool fails closed", async () => {
  const server = fakeServer(), database = db([]);
  registerUsageTool(server, database, undefined);
  const result = await server.tools.get("viper_usage").handler({ days: 1, topRuns: 1 });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, "USAGE_FAILED");
  assert.equal(database.queries.length, 0, "no query without a scope");
});
