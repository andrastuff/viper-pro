import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { TERMS_VERSION } from "../src/auth/onboarding-routes.ts";
import { parseAppConfig } from "../src/config/env.ts";
import { isAgentActor, newAgentActorId, parseAgent } from "../src/custom-agents/definition.ts";
import { narrowEngineTools, withAgentRole } from "../src/custom-agents/prompt.ts";
import { AgentRegistry } from "../src/custom-agents/registry.ts";
import { accountScope, agentHostAccess } from "../src/custom-agents/runtime.ts";
import { agentAllows, hostTool } from "../src/custom-agents/tools.ts";
import { osConnectionId } from "../src/runtime/connection-scope.ts";
import { createProEngineAdapters } from "../src/runtime/engine-options.ts";
import { startPro } from "../src/runtime/start.ts";

const base = "/api/pro/custom-agents";
const input = (extra = {}) => ({ name: "Asisten Uji", instructions: "ROLE_MARKER jawab singkat dan sopan.", tools: ["os_file_read", "os_file_write"],
  tier: "parent", subAgents: [], openGroups: false, ownPrompt: false, ...extra });
const agent = (extra = {}) => ({ ...input(), actorId: newAgentActorId(), accountId: "acc", createdAt: "2026-12-30T00:00:00.000Z", ...extra });
const lookup = (...agents) => ({ get: id => agents.find(item => item.actorId === id) });

function memoryStore(rows = {}) {
  return { rows, settingsWithPrefix: async prefix => Object.entries(rows).filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
    saveSetting: async (key, value) => { rows[key] = value; }, deleteSetting: async key => { delete rows[key]; } };
}

test("a broken or missing definition gives an agent nothing", async () => {
  const good = agent(), store = memoryStore({ "agent.definition.x": "{broken", "agent.definition.y": JSON.stringify({ ...good, tools: "all" }) });
  const registry = new AgentRegistry(store);
  await registry.load();
  assert.deepEqual(registry.list(), []);
  await registry.save(good);
  const reloaded = new AgentRegistry(store);
  await reloaded.load();
  assert.deepEqual(reloaded.get(good.actorId), good);
  assert.equal(agentHostAccess(reloaded)(newAgentActorId()), false, "an unknown agent never reaches the host");
  assert.equal(agentHostAccess(reloaded)("owner"), undefined, "ordinary accounts keep their own rule");
  await reloaded.remove(good.actorId);
  assert.equal(reloaded.get(good.actorId), undefined);
  assert.equal(parseAgent({ ...good, actorId: "owner" }), undefined);
  assert.ok(!isAgentActor("analyst-00000000-0000-0000-0000-000000000000"));
});

test("only ticked tools pass, and workspace_tool cannot reach an unticked one", () => {
  const helper = agent({ tools: ["os_file_read", "workspace_tool"] });
  assert.ok(agentAllows(helper, "os_file_read"));
  assert.ok(!agentAllows(helper, "os_shell_exec") && !agentAllows(undefined, "os_file_read"));
  assert.ok(agentAllows(helper, "workspace_tool", { tool: "os_file_read" }));
  assert.ok(!agentAllows(helper, "workspace_tool", { tool: "os_shell_exec" }) && !agentAllows(helper, "workspace_tool"));
  assert.ok(hostTool("os_shell_exec") && !hostTool("os_file_read"));
});

test("the engine policy enforces the ticked list in every autonomy mode, without external servers", async () => {
  const parsed = parseAppConfig({ VIPER_DB_HOST: "127.0.0.1", VIPER_DB_USER: "fixture", VIPER_DB_NAME: "fixture", VIPER_CURSOR_SECRET: "a".repeat(64),
    VIPER_MODEL_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "fixture-not-real", VIPER_MODEL: "fixture" });
  const helper = agent(), gone = accountScope(newAgentActorId()), scope = accountScope(helper.actorId);
  const hub = { connections: async () => [{ id: "hub-x-0", namespace: "ext" }], decide: () => "execute" };
  const tool = (name, who = scope, connection = osConnectionId(who)) => ({ definition: { ref: { name } }, context: { scope: who, connection: { id: connection } } });
  for (const autonomyLevel of ["conservative", "balanced", "aggressive"]) {
    const adapter = createProEngineAdapters({ config: { ...parsed, autonomyLevel }, osMcpUrl: "http://127.0.0.1:1/mcp", osMcpToken: "a".repeat(64), hub, agents: lookup(helper) });
    assert.notEqual(adapter.policy.decide(tool("os_file_read"), { arguments: {} }), "reject");
    assert.equal(adapter.policy.decide(tool("os_shell_exec"), { arguments: {} }), "reject");
    assert.equal(adapter.policy.decide(tool("os_file_read", scope, "hub-x-0"), { arguments: {} }), "reject");
    assert.equal(adapter.policy.decide(tool("os_file_read", gone), { arguments: {} }), "reject", "deleted agent");
    assert.equal((await adapter.connections(scope)).length, 1);
    assert.match(JSON.stringify(await adapter.instructions(gone, {})), /disabled/);
  }
});

test("the role joins the static prompt and only chosen sub-agents are offered", () => {
  const helper = agent({ subAgents: ["tester"] });
  const messages = [{ id: "a", role: "system", content: [{ type: "text", text: "base" }] }, { id: "b", role: "system", content: [] }];
  const next = withAgentRole(messages, helper);
  assert.equal(next[0].content[0].text, "base");
  assert.match(next[0].content[1].text, /Asisten Uji[\s\S]*ROLE_MARKER/);
  assert.equal(next[1], messages[1]);
  const spawn = { name: "agent_spawn", description: "Start. Profiles: explorer: reads; tester: runs tests. Returns immediately; collect.",
    inputSchema: { type: "object", properties: { profile: { type: "string", enum: ["explorer", "tester"] } } } };
  const tools = [spawn, { name: "agent_wait", inputSchema: {} }, { name: "os_file_read", inputSchema: {} }];
  const [narrowed] = narrowEngineTools(tools, helper.actorId, lookup(helper));
  assert.deepEqual(narrowed.inputSchema.properties.profile.enum, ["tester"]);
  assert.ok(!narrowed.description.includes("explorer") && narrowed.description.includes("tester: runs tests"));
  const alone = agent();
  assert.deepEqual(narrowEngineTools(tools, alone.actorId, lookup(alone)).map(item => item.name), ["os_file_read"]);
  assert.equal(narrowEngineTools(tools, "owner", lookup(helper)), tools, "other accounts are untouched");
});

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function liveHost(t, seen) {
  await mkdir("artifacts", { recursive: true });
  const root = await mkdtemp(path.resolve("artifacts/custom-agent-"));
  const initial = parseAppConfig({ VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: root, VIPER_CURSOR_SECRET: "a".repeat(64), VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0" });
  const config = { ...initial, listen: { host: "127.0.0.1", port: await freePort() } };
  const host = await startPro(config, { createModel: () => ({ provider: "anthropic", model: "fixture", gateway: {
    capabilities: { toolCalling: true, streaming: false, structuredOutput: true, contentTypes: ["text", "json"] },
    generate: async request => { seen.push(request); return { ok: true, decision: { kind: "final", content: [{ type: "text", text: "Halo dari agen" }] },
      usage: { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null } }; } } }) });
  t.after(async () => { await host.close(); await rm(root, { recursive: true, force: true }); });
  const request = async (method, route, body, token, expected = 200) => {
    const response = await fetch(host.address + route, { method, signal: AbortSignal.timeout(20000),
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json().catch(() => ({}));
    assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(data)}`);
    return data;
  };
  await request("GET", "/api/pro/setup/status");
  const { code } = JSON.parse(await readFile(path.join(root, ".viper/state/setup-code.json"), "utf8"));
  const { token } = await request("POST", "/api/pro/setup", { email: "owner@example.com", password: "test-password-long", code });
  await request("POST", "/api/pro/onboarding/model", { skip: true }, token);
  await request("POST", "/api/pro/onboarding/complete", { displayName: "Owner", acceptedTerms: TERMS_VERSION }, token);
  return { request, token };
}

test("the administrator builds, tests, changes and deletes an agent on a running server", { timeout: 90000 }, async t => {
  const seen = [], { request, token } = await liveHost(t, seen);
  await request("GET", base, undefined, undefined, 401);
  const { agents, tools, subAgents } = await request("GET", base, undefined, token);
  assert.deepEqual(agents, []);
  assert.ok(tools.length > 40 && tools.some(tool => tool.name === "os_shell_exec" && tool.host) && tools.some(tool => tool.name === "os_file_read" && !tool.host));
  assert.ok(subAgents.some(item => item.name === "explorer"));
  await request("POST", base, input({ tools: ["no_such_tool"] }), token, 400);
  await request("POST", base, input({ instructions: "x" }), token, 400);
  const made = await request("POST", base, input(), token);
  assert.equal(made.telegram.connected, false);
  assert.equal(made.accountId, undefined);

  const ask = async text => {
    const { runId } = await request("POST", `${base}/${made.id}/messages`, { text }, token);
    for (let i = 0; i < 100; i += 1) {
      const run = await request("GET", `${base}/${made.id}/runs/${runId}`, undefined, token);
      if (run.status === "completed") return run;
      assert.ok(["queued", "running"].includes(run.status), JSON.stringify(run));
      await delay(100);
    }
    assert.fail("agent run did not finish");
  };
  assert.equal((await ask("Halo")).answer, "Halo dari agen");
  const first = seen.at(-1);
  assert.match(JSON.stringify(first.messages), /ROLE_MARKER/);
  assert.deepEqual(first.tools.map(tool => tool.name.replace(/^os__/, "")).filter(name => name.startsWith("os_")).sort(), ["os_file_read", "os_file_write"]);
  assert.ok(!first.tools.some(tool => tool.name === "agent_spawn"));

  const changed = await request("PUT", `${base}/${made.id}`, input({ tools: ["os_file_read"], name: "Nama Baru" }), token);
  assert.equal(changed.name, "Nama Baru");
  await ask("Lagi");
  assert.ok(!JSON.stringify(seen.at(-1).tools).includes("os_file_write"), "an unticked tool disappears on the next message");
  await request("PUT", `${base}/${made.id}/telegram/users`, { userIds: [5] }, token, 400);
  await request("DELETE", `${base}/${made.id}`, undefined, token);
  await request("POST", `${base}/${made.id}/messages`, { text: "Masih ada?" }, token, 404);
  assert.deepEqual((await request("GET", base, undefined, token)).agents, []);
});
