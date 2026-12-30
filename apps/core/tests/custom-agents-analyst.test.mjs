import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { migrateDatabase } from "viper-engine";
import { AnalystInboxes } from "../src/analyst/inbox.ts";
import { ANALYST_GUIDE, ANALYST_INSTRUCTIONS, ANALYST_TOOLS, newAnalystActorId } from "../src/analyst/profile.ts";
import { Studio } from "../src/analyst/studio.ts";
import { parseAppConfig } from "../src/config/env.ts";
import { agentInput, newAgentActorId } from "../src/custom-agents/definition.ts";
import { accountScope, agentAudience } from "../src/custom-agents/runtime.ts";
import { agentTemplates, ANALYST_DRAFT, FULL_ANALYST_DRAFT } from "../src/custom-agents/templates.ts";
import { osConnectionId } from "../src/runtime/connection-scope.ts";
import { createProEngineAdapters } from "../src/runtime/engine-options.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { startOsMcpHttpServer } from "../src/server/os-mcp-server.ts";
import { WorkspaceResourcesPool } from "../src/workspace/resources.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";

/** The agent an analyst account becomes must do what the hard-coded analyst account does. */
const template = ANALYST_DRAFT;
const agentOf = (extra = {}) => ({ ...template, actorId: newAgentActorId(), accountId: "acc", createdAt: "2026-12-31T00:00:00.000Z", ...extra });
const analyst = accountScope(newAnalystActorId()), owner = accountScope("owner-1");
const copy = agentOf(), bare = agentOf({ tools: ["os_file_read"] });
const agents = { get: id => [copy, bare].find(item => item.actorId === id) };

async function host(t) {
  await mkdir("artifacts", { recursive: true });
  const home = await mkdtemp(path.resolve("artifacts", "agent-analyst-")), db = await openProDatabase({ driver: "sqlite", directory: path.join(home, "db") });
  await migrateDatabase(db);
  await migrateProDatabase(db);
  const config = parseAppConfig({ VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: home, VIPER_CURSOR_SECRET: "a".repeat(64) });
  const workspaces = new WorkspaceResourcesPool(new WorkspaceStore(db), config, true, () => owner.actorId, id => id.startsWith("agent-") ? false : undefined);
  const inboxes = new AnalystInboxes(path.join(home, "inbox")), log = [], mails = [], requests = [];
  const studio = new Studio(async request => { requests.push(request); return { exitCode: 0, timedOut: false, log: "isi file", problems: [], skipped: [], shown: [], files: [], preview: Buffer.alloc(0) }; });
  const services = { studio, inboxes, report: {}, audit: entry => log.push(entry), sendEmail: async (scope, message) => { mails.push({ actorId: scope.actorId, ...message }); },
    database: { schema: async () => ({ columns: ["name"], rows: [["employees"]] }),
      query: async sql => { if (/drop/i.test(sql)) throw new Error("refused"); return { columns: ["n"], rows: [[7]], truncated: false, hiddenColumns: ["pin"] }; } } };
  const server = await startOsMcpHttpServer(0, "127.0.0.1", { workspaces, analyst: services, agents }), clients = [];
  t.after(async () => { await Promise.allSettled(clients.map(client => client.close())); await server.close(); await workspaces.close(); await db.end(); await rm(home, { recursive: true, force: true }); });
  const connect = async scope => {
    const client = new Client({ name: "parity", version: "1" }); clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: { authorization: `Bearer ${server.credentialForScope(scope)}` } } }));
    return client;
  };
  return { server, inboxes, log, mails, requests, connect, workspaces };
}

test("over real MCP the agent has the analyst's tools, schemas and results", async t => {
  const f = await host(t), scope = accountScope(copy.actorId), before = await f.connect(analyst), after = await f.connect(scope);
  const byName = list => list.tools.toSorted((a, b) => a.name.localeCompare(b.name));
  const tools = byName(await before.listTools());
  assert.equal(tools.length, 6);
  assert.deepEqual(byName(await after.listTools()), tools, "same names, descriptions and input schemas; nothing else");

  const both = async (name, args, other = args) => {
    const [one, two] = [await before.callTool({ name, arguments: args }), await after.callTool({ name, arguments: other })];
    assert.deepEqual([two.isError ?? false, two.structuredContent, two.content.length], [one.isError ?? false, one.structuredContent, one.content.length], name);
    return two;
  };
  assert.deepEqual((await both("analyst_schema", {})).structuredContent.rows, [["employees"]]);
  assert.deepEqual((await both("analyst_query", { sql: "SELECT 7 n" })).structuredContent.hiddenColumns, ["pin"]);
  assert.equal((await both("analyst_query", { sql: "DROP TABLE x" })).isError, true);
  assert.notEqual((await both("analyst_design", { project: "uji", files: [{ name: "main.py", content: "print(1)" }], data: [{ name: "a", sql: "SELECT 1" }] })).isError, true);
  assert.deepEqual((await both("analyst_email", { to: ["a@example.com"], subject: "S", body: "B" })).structuredContent.sent, ["a@example.com"]);
  assert.deepEqual(f.mails.map(mail => mail.actorId), [analyst.actorId, scope.actorId]);
  const saved = [await f.inboxes.of(analyst.actorId).save("a.csv", Buffer.from("x,y\n1,2")), await f.inboxes.of(scope.actorId).save("a.csv", Buffer.from("x,y\n1,2"))];
  const opened = await after.callTool({ name: "analyst_attachment", arguments: { name: saved[1].name } });
  assert.equal(opened.structuredContent.text, "isi file");
  assert.equal((await after.callTool({ name: "analyst_attachment", arguments: { name: saved[0].name } })).isError, true, "another bot's file stays closed");
  assert.deepEqual(new Set(f.log.map(entry => entry.actorId)), new Set([analyst.actorId, scope.actorId]), "both are in the audit log");
});

test("only agents that ticked them get the analyst tools", async t => {
  const f = await host(t), names = async scope => (await (await f.connect(scope)).listTools()).tools.map(tool => tool.name);
  assert.ok(!(await names(owner)).some(name => name.startsWith("analyst_")), "the owner's own chat is unchanged");
  assert.deepEqual(await names(accountScope(bare.actorId)), ["os_file_read"]);
  const catalog = (await f.server.toolCatalog(owner)).filter(tool => tool.name.startsWith("analyst_"));
  assert.deepEqual(catalog.map(tool => tool.name).sort(), [...ANALYST_TOOLS].sort());
  assert.ok(catalog.every(tool => !tool.host));
});

test("the policy matches the analyst account in every autonomy mode", () => {
  const parsed = parseAppConfig({ VIPER_DB_HOST: "127.0.0.1", VIPER_DB_USER: "fixture", VIPER_DB_NAME: "fixture", VIPER_CURSOR_SECRET: "a".repeat(64),
    VIPER_MODEL_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "fixture-not-real", VIPER_MODEL: "fixture" });
  const call = (scope, name) => ({ definition: { ref: { name } }, context: { scope, connection: { id: osConnectionId(scope) } } });
  for (const autonomyLevel of ["conservative", "balanced", "aggressive"]) for (const safeMode of [true, false]) {
    const { policy } = createProEngineAdapters({ config: { ...parsed, autonomyLevel, safeMode }, osMcpUrl: "http://127.0.0.1:1/mcp", osMcpToken: "a".repeat(64), agents });
    for (const name of [...ANALYST_TOOLS, "os_shell_exec", "python_execute", "email_send", "conversation_search"]) {
      const decide = scope => policy.decide(call(scope, name), { arguments: {} });
      assert.equal(decide(accountScope(copy.actorId)), decide(analyst), `${autonomyLevel} ${safeMode} ${name}`);
    }
    assert.equal(policy.decide(call(accountScope(bare.actorId), "analyst_query"), { arguments: {} }), "reject");
  }
});

test("the template is a valid agent with the analyst's guide, group access and inbox", async () => {
  for (const draft of [template, FULL_ANALYST_DRAFT]) {
    assert.deepEqual(agentInput.parse(draft), draft);
    assert.ok(draft.instructions.includes(ANALYST_GUIDE));
  }
  assert.equal(template.instructions, ANALYST_INSTRUCTIONS);
  assert.deepEqual(agentTemplates([{ name: "analyst_query" }]), [], "not offered on a server without the tools");
  const audience = agentAudience(agents, { byId: async id => ({ actorId: id }) }, { resolve: async () => ({ workspaceRoot: "ws" }) }, new AnalystInboxes("inbox"));
  const target = await audience(copy.actorId);
  assert.ok(target.openGroups && target.inbox && target.inboundDir === undefined);
  assert.equal((await audience(bare.actorId)).inbox, undefined);
});
