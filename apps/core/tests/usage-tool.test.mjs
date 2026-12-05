// viper_usage: the agent reads its own token ledger; scope comes from the credential, never from arguments.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { migrateDatabase, openSqliteDatabase } from "viper-engine";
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

test("runId with includeEvents=true returns run status, chronological events, and call failure details", async () => {
  const server = fakeServer();
  const database = {
    dialect: "sqlite",
    queries: [],
    query: async function (sql, values) {
      this.queries.push({ sql, values });
      if (sql.includes("FROM viper_engine.model_calls")) {
        return { rows: [{ id: "mc-1", outcome: "failed", started_ms: "1000", ended_ms: "2000", input_tokens: "100", output_tokens: "0", cache_read_tokens: "0", cache_write_tokens: "0", failure_code: "PROVIDER_ERROR", failure_detail: "rate limit" }] };
      }
      if (sql.includes("FROM viper_engine.runs")) {
        return { rows: [{ id: "run-fail", status: "failed", revision: 3 }] };
      }
      if (sql.includes("FROM viper_engine.run_events")) {
        // Returned DESC by SQL, reversed to chronological by runDiagnostics
        return { rows: [
          { sequence: 2, type: "run.failed", step_id: "s1", model_call_id: "mc-1", tool_call_id: null, payload: JSON.stringify({ reason: "rate limit" }) },
          { sequence: 1, type: "run.started", step_id: null, model_call_id: null, tool_call_id: null, payload: { ok: true } },
        ] };
      }
      return { rows: [] };
    },
  };
  registerUsageTool(server, database, scope);
  const result = await server.tools.get("viper_usage").handler({ days: 3, topRuns: 8, runId: "run-fail", includeEvents: true });
  assert.equal(result.isError, undefined);
  const data = result.structuredContent;
  assert.equal(data.calls[0].failureCode, "PROVIDER_ERROR");
  assert.equal(data.calls[0].failureDetail, "rate limit");
  assert.equal(data.calls[0].outputTokens, 0);
  assert.deepEqual(data.run, { id: "run-fail", status: "failed", revision: 3 });
  assert.equal(data.events.length, 2);
  assert.equal(data.events[0].sequence, 1);
  assert.equal(data.events[1].type, "run.failed");
  assert.deepEqual(data.events[1].payload, { reason: "rate limit" });
  assert.ok(database.queries.every(({ values }) => values[0] === "actor-1"), "all diagnostic queries are scoped to caller");
});

test("runId with includeEvents=true handles missing run and malformed event payload safely", async () => {
  const server = fakeServer();
  const database = {
    dialect: "sqlite",
    queries: [],
    query: async function (sql, values) {
      this.queries.push({ sql, values });
      if (sql.includes("FROM viper_engine.run_events")) {
        return { rows: [{ sequence: 1, type: "run.failed", step_id: null, model_call_id: null, tool_call_id: null, payload: "{not-json" }] };
      }
      return { rows: [] };
    },
  };
  registerUsageTool(server, database, scope);
  const result = await server.tools.get("viper_usage").handler({ days: 3, topRuns: 8, runId: "missing-run", includeEvents: true });
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent.calls, []);
  assert.equal(result.structuredContent.run, null);
  assert.equal(result.structuredContent.events[0].payload, "{not-json");
});

test("runId with includeTools=true returns chronological tool_calls with bounded outcomeSummary", async () => {
  const server = fakeServer();
  const longErr = "E".repeat(400);
  const database = {
    dialect: "postgres",
    queries: [],
    query: async function (sql, values) {
      this.queries.push({ sql, values });
      if (sql.includes("FROM viper_engine.tool_calls")) {
        return {
          rows: [
            { id: "tc-2", step_id: "step-2", tool_name: "os_shell_exec", status: "failed", attempts: 1, outcome: { error: longErr } },
            { id: "tc-1", step_id: "step-1", tool_name: "os_grep", status: "succeeded", attempts: 1, outcome: { ok: true } },
          ],
        };
      }
      return { rows: [] };
    },
  };
  registerUsageTool(server, database, scope);
  const result = await server.tools.get("viper_usage").handler({ days: 3, topRuns: 8, runId: "run-1", includeTools: true });
  assert.equal(result.isError, undefined);
  const tools = result.structuredContent.tools;
  assert.equal(tools.length, 2);
  assert.equal(tools[0].id, "tc-1");
  assert.equal(tools[1].id, "tc-2");
  assert.equal(tools[1].toolName, "os_shell_exec");
  assert.equal(tools[1].status, "failed");
  assert.ok(tools[1].outcomeSummary.length <= 300);
  assert.ok(database.queries.every(({ values }) => values[0] === "actor-1"));
});

test("SQLite runId with includeTools=true queries tool_calls cleanly and extracts outcomeSummary from messages", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "viper-usage-sqlite-"));
  const sqliteDb = await openSqliteDatabase({ engine: path.join(dir, "engine.db"), pro: path.join(dir, "pro.db") });
  t.after(async () => { await sqliteDb.end(); await rm(dir, { recursive: true, force: true }); });
  await migrateDatabase(sqliteDb);
  await sqliteDb.query(`INSERT INTO viper_engine.conversations (id, actor_id, app_id, tenant_key, created_at_ms, updated_at_ms)
    VALUES ('conv-1','actor-1','viper-pro','',1,1)`);
  await sqliteDb.query(`INSERT INTO viper_engine.runs (id, actor_id, app_id, tenant_key, conversation_id, status, created_at_ms, updated_at_ms)
    VALUES ('run-sq-1','actor-1','viper-pro','','conv-1','completed',1,10)`);
  await sqliteDb.query(`INSERT INTO viper_engine.run_steps (run_id, step_index, id, actor_id, app_id, tenant_key, started_at_ms)
    VALUES ('run-sq-1',1,'step-1','actor-1','viper-pro','',2)`);
  await sqliteDb.query(`INSERT INTO viper_engine.mcp_servers (id, app_id, tenant_key, transport, endpoint_ref, created_at_ms, updated_at_ms)
    VALUES ('srv-os','viper-pro','','streamable_http','http://127.0.0.1:4401/mcp',1,1)`);
  await sqliteDb.query(`INSERT INTO viper_engine.mcp_connections (id, server_id, actor_id, app_id, tenant_key, auth_state, created_at_ms, updated_at_ms)
    VALUES ('conn-1','srv-os','actor-1','viper-pro','','ready',1,1)`);
  const digest = "a".repeat(64);
  await sqliteDb.query(`INSERT INTO viper_engine.tool_calls
    (run_id, id, actor_id, app_id, tenant_key, step_id, status, attempts, connection_id, server_id, tool_name, definition_version, arguments_digest, requires_approval, created_at_ms, updated_at_ms)
    VALUES ('run-sq-1','tc-sq-1','actor-1','viper-pro','','step-1','succeeded',1,'conn-1','srv-os','web_search','v1',?,0,3,4)`, [digest]);
  await sqliteDb.query(`INSERT INTO viper_engine.messages
    (id, actor_id, app_id, tenant_key, conversation_id, run_id, position, role, content, tool_call_id, outcome, created_at_ms)
    VALUES ('msg-1','actor-1','viper-pro','','conv-1','run-sq-1',1,'tool',?,'tc-sq-1','success',4)`,
  [JSON.stringify([{ type: "text", text: "Search completed cleanly" }])]);

  const server = fakeServer();
  registerUsageTool(server, sqliteDb, scope);
  const result = await server.tools.get("viper_usage").handler({ days: 3, topRuns: 8, runId: "run-sq-1", includeTools: true });
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.tools.length, 1);
  assert.equal(result.structuredContent.tools[0].id, "tc-sq-1");
  assert.equal(result.structuredContent.tools[0].toolName, "web_search");
  assert.equal(result.structuredContent.tools[0].status, "succeeded");
  assert.match(result.structuredContent.tools[0].outcomeSummary, /Search completed cleanly/);
});
