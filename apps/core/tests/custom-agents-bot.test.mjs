import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { migrateDatabase } from "viper-engine";
import { AnalystInboxes } from "../src/analyst/inbox.ts";
import { SecretBox } from "../src/auth/crypto.ts";
import { AuthStore } from "../src/auth/store.ts";
import { TelegramConnections } from "../src/channels/telegram/connections.ts";
import { AgentRegistry } from "../src/custom-agents/registry.ts";
import { accountScope, agentAudience, agentModel } from "../src/custom-agents/runtime.ts";
import { AgentService } from "../src/custom-agents/service.ts";
import { userModelSelection } from "../src/models/user-selection.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";

const input = (extra = {}) => ({ name: "Asisten", instructions: "Jawab dengan sopan.", tools: ["os_file_read"], tier: "parent", subAgents: [], openGroups: false, ...extra });
const tool = name => ({ name, description: "", host: false, readOnly: true });

async function setup(t) {
  await mkdir("artifacts", { recursive: true });
  const directory = await mkdtemp(path.resolve("artifacts", "custom-agent-bot-"));
  const db = await openProDatabase({ driver: "sqlite", directory });
  t.after(async () => { await db.end(); await rm(directory, { recursive: true, force: true }); });
  await migrateDatabase(db);
  await migrateProDatabase(db);
  const store = new AuthStore(db), registry = new AgentRegistry(store), connections = new TelegramConnections(store, new SecretBox("k".repeat(64)));
  const events = [];
  const supervisor = { start: async id => { events.push(`start ${id}`); }, stop: async id => { events.push(`stop ${id}`); }, status: () => ({ state: "running", lastError: null }), paused: async () => false };
  const service = new AgentService({ store, registry, connections, supervisor, tools: async () => [tool("os_file_read")], subAgents: () => [], resetModel: async () => { events.push("model"); }, refreshTools: async () => { events.push("tools"); },
    adminFor: token => ({ me: async () => ({ id: Number(token.split(":")[0]), username: `bot${token.split(":")[0]}` }), deleteWebhook: async () => undefined }) });
  return { store, registry, connections, service, events, directory };
}

test("each agent gets its own bot, account and controller", async t => {
  const { store, registry, connections, service, events, directory } = await setup(t);
  const one = await service.create(input()), two = await service.create(input({ name: "Kedua", openGroups: true }));
  const account = registry.get(one.id).accountId;
  const connected = await service.connect(one.id, "11:token");
  assert.equal(connected.telegram.bot.username, "bot11");
  assert.ok(!JSON.stringify(connected).includes("11:token"), "the bot token never leaves the server");
  assert.deepEqual(events, [`start ${account}`]);
  await assert.rejects(service.connect(two.id, "11:token"), error => error.code === "TELEGRAM_BOT_IN_USE");

  await assert.rejects(service.allow(one.id, [7]), error => error.code === "TELEGRAM_NOT_PAIRED");
  const { link } = await service.pair(one.id);
  assert.ok(await connections.pair(account, new URL(link).searchParams.get("start"), 100, "pemilik"));
  assert.deepEqual((await service.allow(one.id, [7, 100])).telegram.allowedUsers, [100, 7], "the controller stays first");
  assert.deepEqual((await service.allow(one.id, [])).telegram.allowedUsers, []);

  const audience = agentAudience(registry, store, { resolve: async () => ({ workspaceRoot: directory }) }, new AnalystInboxes(path.join(directory, "inbox")));
  assert.deepEqual(await audience(account), { inboundDir: path.join(directory, "input") });
  assert.equal((await audience(registry.get(two.id).accountId)).openGroups, true);
  const other = await store.createServiceAccount({ username: "biasa", displayName: "Biasa", actorId: "analyst-00000000-0000-0000-0000-000000000000" });
  assert.equal(await audience(other.id), undefined, "the analyst and other accounts keep their own rules");

  const viperToken = (await connections.get(account)).viperToken;
  assert.ok(await store.identify(viperToken));
  await service.remove(one.id);
  assert.ok(events.includes(`stop ${account}`));
  assert.equal(await store.identify(viperToken), null, "a deleted agent cannot sign in");
  assert.equal(registry.get(one.id), undefined);
  assert.equal((await service.list()).length, 1);
});

test("newly ticked tools reconnect the agent, so they work without a restart", async t => {
  const { service, events } = await setup(t);
  const made = await service.create(input({ tools: [] }));
  await service.update(made.id, input({ tools: [], name: "Baru" }));
  assert.deepEqual(events, []);
  await service.update(made.id, input({ tools: ["os_file_read"] }));
  assert.deepEqual(events, ["tools"]);
});

test("a changed tier resets the picked model, and an agent follows the owner's model", async t => {
  const { store, registry, service, events } = await setup(t);
  const made = await service.create(input());
  await service.update(made.id, input({ name: "Baru" }));
  assert.deepEqual(events, []);
  await service.update(made.id, input({ tier: "fast" }));
  assert.deepEqual(events, ["model"]);

  const model = id => ({ id, name: id });
  const catalog = { current: { provider: "openai", model: "gpt-main" }, providers: [{ id: "openai", name: "OpenAI", enabled: true, models: [model("gpt-main"), model("gpt-main-mini")] }] };
  const manager = { getCatalog: () => catalog, isConfigured: () => true };
  const inherit = agentModel(registry, { cachedOwnerActor: () => "owner" });
  const selection = userModelSelection(store, manager, undefined, undefined, { inherit });
  assert.equal((await selection.current(accountScope(made.id))).model, "gpt-main-mini");
  await service.update(made.id, input({ tier: "parent" }));
  assert.equal((await selection.current(accountScope(made.id))).model, "gpt-main");
  assert.equal(inherit(accountScope("owner")), undefined);
});
