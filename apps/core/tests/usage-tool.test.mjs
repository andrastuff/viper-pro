// viper_usage: the agent reads its own token ledger; scope comes from the credential, never from arguments.
import assert from "node:assert/strict";
import test from "node:test";
import { registerUsageTool } from "../src/usage/mcp.ts";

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

test("without an engine-issued scope the tool fails closed", async () => {
  const server = fakeServer(), database = db([]);
  registerUsageTool(server, database, undefined);
  const result = await server.tools.get("viper_usage").handler({ days: 1, topRuns: 1 });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, "USAGE_FAILED");
  assert.equal(database.queries.length, 0, "no query without a scope");
});
