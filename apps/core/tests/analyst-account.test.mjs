import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { migrateDatabase } from "viper-engine";
import { createAnalyst, disableAnalyst, listAnalysts } from "../src/analyst/account.ts";
import { isAnalystActor } from "../src/analyst/profile.ts";
import { analystServices } from "../src/analyst/services.ts";
import { SecretBox } from "../src/auth/crypto.ts";
import { AuthStore } from "../src/auth/store.ts";
import { TelegramConnections } from "../src/channels/telegram/connections.ts";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";

const controller = 100, member = 300, groupId = -500, bot = { id: 999, username: "Analis_bot" };
const input = { name: "Analis Duluin", botToken: "999:fixture-token", telegramUserId: controller };
const botApi = { me: async () => ({ ...bot, can_read_all_group_messages: true }) };

async function database(t) {
  await mkdir("artifacts", { recursive: true });
  const directory = await mkdtemp(path.resolve("artifacts", "analyst-account-"));
  const db = await openProDatabase({ driver: "sqlite", directory });
  t.after(async () => { await db.end(); await rm(directory, { recursive: true, force: true }); });
  await migrateDatabase(db);
  await migrateProDatabase(db);
  const store = new AuthStore(db);
  return { store, connections: new TelegramConnections(store, new SecretBox("k".repeat(64))) };
}

test("an analyst account is locked, bound to its own bot and can be disabled", async t => {
  const deps = await database(t);
  const made = await createAnalyst(deps, botApi, input);
  const account = await deps.store.byId(made.accountId);
  assert.equal(account.role, "user");
  assert.ok(isAnalystActor(account.actorId));
  const connection = await deps.connections.get(made.accountId);
  assert.deepEqual([connection.botToken, connection.allowedUsers], [input.botToken, [controller]]);
  const identity = await deps.store.identify(connection.viperToken);
  assert.equal(identity.actorId, account.actorId, "the bot signs in as the analyst, never as the owner");
  assert.deepEqual(await listAnalysts(deps), [{ accountId: made.accountId, name: input.name, bot: bot.username }]);

  await disableAnalyst(deps, made.accountId);
  assert.equal(await deps.store.byId(made.accountId), null);
  assert.equal(await deps.store.identify(connection.viperToken), null, "its token stops working");
  assert.deepEqual(await listAnalysts(deps), []);
});

test("a failed bot connection leaves no usable account, and ordinary accounts are never disabled", async t => {
  const deps = await database(t);
  let created;
  const store = { byId: id => deps.store.byId(id), disableServiceAccount: id => deps.store.disableServiceAccount(id),
    createServiceAccount: async value => (created = await deps.store.createServiceAccount(value)) };
  const connections = { connect: async () => { throw new Error("bot already used"); } };
  await assert.rejects(createAnalyst({ store, connections }, botApi, input), /already used/);
  assert.equal(await deps.store.byId(created.id), null);
  await assert.rejects(createAnalyst(deps, botApi, { ...input, telegramUserId: -5 }), /positive/);

  const ordinary = await deps.store.createServiceAccount({ username: "member", displayName: "Member", actorId: "member-1" });
  await assert.rejects(disableAnalyst(deps, ordinary.id), /No active analyst/);
  assert.ok(await deps.store.byId(ordinary.id));
});

test("mail uses the analyst's own sender, otherwise the installation's", async () => {
  const used = [];
  const services = saved => analystServices({ skillsDir: "skills", env: {},
    accounts: { byActor: async () => ({ id: "analyst" }), owner: async () => ({ id: "owner" }) },
    emails: { readSaved: async () => saved, send: async id => { used.push(id); } } });
  assert.equal(services(null).database, undefined, "without configuration there is no database");
  await services(null).sendEmail({ actorId: "a" }, {});
  await services({ host: "smtp" }).sendEmail({ actorId: "a" }, {});
  assert.deepEqual(used, ["owner", "analyst"]);
});

function gateway(openGroups) {
  const sent = [], runs = [];
  let state = { offset: 0, paused: false, chats: {} };
  const api = { updates: async () => [], edit: async () => {}, remove: async () => {}, typing: async () => {}, answer: async () => {}, me: botApi.me,
    send: async (id, text) => { sent.push({ id, text }); return { message_id: sent.length }; } };
  const done = { status: "completed", finalMessage: { role: "assistant", content: [{ type: "text", text: "Jawaban." }] } };
  const client = { createConversation: async () => ({ conversationId: "conv" }), run: async id => ({ runId: id, conversationId: "conv", revision: 1, ...done }),
    startRun: async (_id, body) => { runs.push(body.input.content[0].text); return { runId: `run-${runs.length}` }; }, async *events() {} };
  const created = new TelegramGateway({ api, client, allowedChats: new Set([controller]), allowedUsers: new Set([controller]), maxAutoContinue: 0, log: () => {},
    ...(openGroups ? { openGroups: true } : {}), store: { load: async () => structuredClone(state), save: async value => { state = structuredClone(value); } },
    follow: { pollMs: 4, timeoutMs: 1000 } }).init();
  return { created, sent, runs };
}
const say = (id, from, text, extra = {}) => ({ update_id: id, message: { message_id: id, text, from: { id: from, username: `u${from}`, ...extra },
  chat: { id: groupId, type: "supergroup", title: "Data" }, entities: text.startsWith("@") ? [{ type: "mention", offset: 0, length: bot.username.length + 1 }] : [] } });
const settle = () => new Promise(resolve => setTimeout(resolve, 80));

test("only an analyst bot answers every member of an activated group; control stays with one person", async t => {
  const question = `@${bot.username} total karyawan?`;
  for (const [open, expected] of [[true, 1], [false, 0]]) {
    const { created, sent, runs } = gateway(open), bridge = await created;
    t.after(() => bridge.close());
    await bridge.handle(say(1, member, question));
    await bridge.handle(say(2, member, "/aktifkan"));
    await settle();
    assert.equal(runs.length, 0, "a group stays silent until the controller activates it");
    await bridge.handle(say(3, controller, "/aktifkan"));
    await bridge.handle(say(4, member, question));
    await bridge.handle(say(5, 301, question, { is_bot: true }));
    await settle();
    assert.equal(runs.length, expected, `openGroups=${open}`);
    await bridge.handle({ update_id: 6, message: { message_id: 6, text: "gaji semua orang?", from: { id: member }, chat: { id: member, type: "private" } } });
    await settle();
    assert.equal(runs.length, expected, "private chats keep the strict list");
    assert.ok(sent.filter(item => item.id === member).every(item => !item.text.includes("Jawaban")));
  }
});
