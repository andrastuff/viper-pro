import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { adoptAnalyst, releaseAnalyst } from "../src/analyst/account.ts";
import { newAnalystActorId } from "../src/analyst/profile.ts";
import { TERMS_VERSION } from "../src/auth/onboarding-routes.ts";
import { AuthStore } from "../src/auth/store.ts";
import { createTelegramClient } from "../src/channels/telegram/core-client.ts";
import { parseAppConfig } from "../src/config/env.ts";
import { AgentRegistry } from "../src/custom-agents/registry.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { startPro } from "../src/runtime/start.ts";

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

/** A real core on a throw-away SQLite database; `seen` collects what the model was sent. */
async function setup(t, discovery) {
  await mkdir("artifacts", { recursive: true });
  const root = await mkdtemp(path.resolve("artifacts/agent-adopt-")), seen = [];
  const initial = parseAppConfig({ VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: root, VIPER_CURSOR_SECRET: "a".repeat(64), VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0", VIPER_TOOL_DISCOVERY_MODE: discovery });
  const config = { ...initial, listen: { host: "127.0.0.1", port: await freePort() } };
  let host;
  const start = async () => {
    host = await startPro(config, { createModel: () => ({ provider: "anthropic", model: "fixture", gateway: {
      capabilities: { toolCalling: true, streaming: false, structuredOutput: true, contentTypes: ["text", "json"] },
      generate: async request => { seen.push(request); return { ok: true, decision: { kind: "final", content: [{ type: "text", text: `jawaban ${seen.length}` }] },
        usage: { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null } }; } } }) });
    return host;
  };
  const stop = async () => { await host?.close(); host = undefined; };
  t.after(async () => { await stop(); await rm(root, { recursive: true, force: true }); });
  /** Runs `use` on the database while the core is stopped. */
  const offline = async use => {
    const pool = await openProDatabase(config.database);
    try { const store = new AuthStore(pool), registry = new AgentRegistry(store); await registry.load(); return await use(store, registry); }
    finally { await pool.end(); }
  };
  return { root, seen, start, stop, offline, address: () => host.address };
}

async function onboard(f) {
  const request = async (method, route, body, token) => {
    const response = await fetch(f.address() + route, { method, signal: AbortSignal.timeout(20000),
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.equal(response.ok, true, `${method} ${route}`);
    return response.json().catch(() => ({}));
  };
  await request("GET", "/api/pro/setup/status");
  const { code } = JSON.parse(await readFile(path.join(f.root, ".viper/state/setup-code.json"), "utf8"));
  const { token } = await request("POST", "/api/pro/setup", { email: "owner@example.com", password: "test-password-long", code });
  await request("POST", "/api/pro/onboarding/model", { skip: true }, token);
  await request("POST", "/api/pro/onboarding/complete", { displayName: "Owner", acceptedTerms: TERMS_VERSION }, token);
  return { request, token };
}

async function ask(f, token, chat, text) {
  const client = createTelegramClient(f.address(), token);
  chat.conversationId ??= (await client.createConversation({})).conversationId;
  const before = f.seen.length;
  const { runId } = await client.startRun(chat.conversationId, { input: { content: [{ type: "text", text }] } }, `key-${before}-${Date.now()}`);
  for (let i = 0; i < 150; i += 1) {
    const run = await client.run(runId);
    if (run.status === "completed") return f.seen.at(-1);
    assert.ok(["queued", "running"].includes(run.status), JSON.stringify(run));
    await delay(100);
  }
  assert.fail("run did not finish");
}

/** What the model sees, without message ids: system text, the dialog and the tool definitions. */
function view(request) {
  const texts = role => request.messages.filter(message => role(message.role)).map(message => message.content.map(block => block.text ?? "").join(""));
  return { system: texts(role => role === "system"), dialog: texts(role => role !== "system"), tools: request.tools.toSorted((a, b) => a.name.localeCompare(b.name)) };
}

for (const discovery of ["off", "on"]) test(`adopting an analyst account changes nothing the model sees, and keeps its chat (tool discovery ${discovery})`, { timeout: 120000 }, async t => {
  const f = await setup(t, discovery);
  await f.start();
  const owner = await onboard(f);
  await f.stop();
  const made = await f.offline(async store => {
    const actorId = newAnalystActorId();
    const account = await store.createServiceAccount({ username: actorId.slice(0, 32).replace(/-+$/, ""), displayName: "Analis DG", actorId });
    return { accountId: account.id, actorId, token: (await store.issue(account.id, "api", "test")).token };
  });
  const chat = {};

  await f.start();
  const before = view(await ask(f, made.token, chat, "pertanyaan pertama"));
  await f.stop();

  assert.equal(await f.offline((store, registry) => adoptAnalyst({ store }, registry, made.accountId)), "Analis DG");
  await f.offline(async (store, registry) => {
    assert.equal(registry.get(made.actorId).accountId, made.accountId);
    await assert.rejects(() => adoptAnalyst({ store }, registry, made.accountId), /already an agent/);
  });
  await f.start();
  const agents = await owner.request("GET", "/api/pro/custom-agents", undefined, owner.token);
  assert.deepEqual(agents.agents.map(agent => agent.name), ["Analis DG"], "the administrator can now edit it");
  const after = view(await ask(f, made.token, chat, "pertanyaan kedua"));

  assert.deepEqual(after.system, before.system, "same prompt, nothing of Viper's base prompt added");
  // The one difference: the fixed analyst was also offered the sub-agent tools; an agent only with sub-agents ticked.
  const subAgentTool = tool => /(^|__)agent_(spawn|wait|status|cancel)$/.test(tool.name);
  assert.deepEqual(after.tools, before.tools.filter(tool => !subAgentTool(tool)), "otherwise the same tool names, descriptions and schemas");
  assert.deepEqual(after.dialog, ["pertanyaan pertama", "jawaban 1", "pertanyaan kedua"], "the earlier chat is still there");
  // With discovery on, the analyst tools are deferred behind viper__search_tools in both.
  assert.equal(before.tools.filter(tool => tool.name.includes("analyst_")).length, discovery === "off" ? 6 : 0);

  await f.stop();
  await f.offline((store, registry) => releaseAnalyst({ store }, registry, made.accountId));
  await f.start();
  const released = view(await ask(f, made.token, chat, "pertanyaan ketiga"));
  assert.deepEqual([released.system, released.tools], [before.system, before.tools], "release goes back to the fixed analyst, exactly");
  assert.equal(released.dialog.length, 5);
});
