// An agent has one account but several audiences: a group must never see the controller's private chat, in no tool.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { migrateDatabase } from "viper-engine";
import { registerConversationTools } from "../src/conversations/mcp.ts";
import { ConversationHistoryReader } from "../src/conversations/reader.ts";
import { agentReach, closedReach } from "../src/custom-agents/reach.ts";
import { accountScope } from "../src/custom-agents/runtime.ts";
import { registerFollowupTools } from "../src/followups/mcp.ts";
import { FollowupStore } from "../src/followups/store.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";

const ACTOR = "agent-00000000-0000-4000-8000-000000000001", OTHER = "agent-00000000-0000-4000-8000-000000000002";
const CONTROLLER = 100, GROUP = -200, SECOND_GROUP = -300;
const T0 = Date.parse("2026-12-30T10:00:00Z");

async function setup(t) {
  await mkdir("artifacts", { recursive: true });
  const directory = await mkdtemp(path.resolve("artifacts", "agent-reach-"));
  const db = await openProDatabase({ driver: "sqlite", directory });
  t.after(async () => { await db.end(); await rm(directory, { recursive: true, force: true }); });
  await migrateDatabase(db); await migrateProDatabase(db);
  let n = 0;
  const chat = async (actor, id, title, words, status = "completed", parent = null) => {
    const at = T0 + (n += 1) * 1000;
    await db.query(`INSERT INTO viper_engine.conversations (id, actor_id, app_id, tenant_key, title, next_message_position, created_at_ms, updated_at_ms)
      VALUES ($1,$2,'viper-pro','',$3,1,$4,$4)`, [`conversation-${id}`, actor, title, at]);
    await db.query(`INSERT INTO viper_engine.runs (id, actor_id, app_id, tenant_key, conversation_id, status, parent_run_id, root_run_id, depth, spawn_key, created_at_ms, updated_at_ms)
      VALUES ($1,$2,'viper-pro','',$3,$4,$5,$5,$6,$7,$8,$8)`, [`run-${id}`, actor, `conversation-${id}`, status, parent, parent ? 1 : 0, parent ? id : null, at]);
    await db.query(`INSERT INTO viper_engine.messages (id, actor_id, app_id, tenant_key, conversation_id, run_id, position, role, content, created_at_ms)
      VALUES ($1,$2,'viper-pro','',$3,$4,1,'user',$5,$6)`, [`message-${id}`, actor, `conversation-${id}`, `run-${id}`, JSON.stringify([{ type: "text", text: words }]), at]);
  };
  await chat(ACTOR, "dm", "Telegram · halo", "gaji direktur rahasia");
  await chat(ACTOR, "group-old", "Telegram · lama", "gaji rata-rata grup lama");
  await chat(ACTOR, "group", "Telegram · grup", "gaji divisi grup", "running");
  await chat(ACTOR, "second", "Telegram · grup dua", "gaji grup dua", "running");
  await chat(ACTOR, "web", "Uji · coba", "gaji uji web", "running");
  await chat(ACTOR, "orphan", "Telegram · Uji · tidak dikenal", "gaji yatim", "running");
  await chat(OTHER, "foreign", "Telegram · lain", "gaji agen lain");
  const state = { chats: { [CONTROLLER]: { conversationId: "conversation-dm" }, [SECOND_GROUP]: { conversationId: "conversation-second" },
    [GROUP]: { conversationId: "conversation-group", pastConversationIds: ["conversation-group-old"] } } };
  const reachOf = agentReach(db, { get: id => id === ACTOR ? { actorId: ACTOR, accountId: "acc" } : undefined },
    { get: async () => ({ chat: { id: CONTROLLER } }), stateStore: () => ({ load: async () => state }) });
  const tools = new Map(), server = { registerTool: (name, _config, handler) => tools.set(name, handler) };
  const store = new FollowupStore(db);
  registerConversationTools(server, new ConversationHistoryReader(db), accountScope(ACTOR), reachOf);
  registerFollowupTools(server, store, accountScope(ACTOR), reachOf);
  const call = async (from, name, args = {}) => (await tools.get(name)(args, { _meta: from ? { "viper/runId": `run-${from}` } : {} })).structuredContent;
  return { db, call, chat, reachOf, store };
}
const ids = result => result.data.results.map(hit => hit.conversationId.replace("conversation-", "")).sort();

test("a group sees only its own chats, also from before /new; the controller and the administrator see all of the agent", async t => {
  const { call } = await setup(t);
  assert.deepEqual(ids(await call("group", "conversation_search", { query: "gaji", limit: 10 })), ["group-old"]);
  assert.deepEqual((await call("group", "conversation_recent", { limit: 20 })).data.items.map(item => item.conversationId), ["conversation-group-old"]);
  assert.deepEqual(ids(await call("second", "conversation_search", { query: "gaji", limit: 10 })), []);
  // Active chats are left out of a cross-chat search, so "dm" sees the finished ones; "web" likewise.
  for (const from of ["dm", "web"]) {
    const found = ids(await call(from, "conversation_search", { query: "gaji", limit: 10 }));
    assert.ok(found.includes("dm") && found.includes("group-old"), `${from}: ${found}`);
    assert.ok(!found.includes("foreign"), "never another agent");
  }
});

test("naming a private chat from a group does not open it, and looks the same as a chat that does not exist", async t => {
  const { call } = await setup(t);
  const missing = (await call("group", "conversation_read", { conversationId: "conversation-none", offset: 0 })).error.message;
  for (const [name, args] of [["conversation_read", { offset: 0 }], ["conversation_read", { messageId: "message-dm", offset: 0 }], ["conversation_search", { query: "gaji" }]]) {
    const result = await call("group", name, { conversationId: "conversation-dm", ...args });
    assert.equal(result.data, undefined);
    assert.equal(result.error.message, missing);
  }
  assert.ok((await call("dm", "conversation_read", { conversationId: "conversation-group-old", offset: 0 })).data);
});

test("a run that fits nowhere sees only itself, a sub-agent what its parent sees, and an unknown run nothing", async t => {
  const { chat, reachOf, call } = await setup(t);
  const scope = accountScope(ACTOR);
  assert.deepEqual(await reachOf(scope, "run-orphan"), { conversationId: "conversation-orphan", only: ["conversation-orphan"] });
  await chat(ACTOR, "child", null, "tugas", "running", "run-group");
  assert.deepEqual((await reachOf(scope, "run-child")).only, ["conversation-group-old", "conversation-group"]);
  assert.deepEqual(await reachOf(scope, "run-dm"), { conversationId: "conversation-dm" });
  for (const run of [undefined, "run-none", "run-foreign"]) await assert.rejects(reachOf(scope, run));
  await assert.rejects(closedReach(scope, "run-dm"));
  assert.equal((await call(undefined, "conversation_search", { query: "gaji" })).data, undefined);
});

test("schedules belong to the chat they are asked in", async t => {
  const { call } = await setup(t);
  const create = (from, extra = {}) => call(from, "schedule_create", { kind: "recurring", cron: "0 8 * * 1", timezone: "Asia/Jakarta", prompt: "Laporan mingguan", ...extra });
  // Several chats are active at once: without the calling chat the store could not tell which one is meant.
  const group = (await create("group")).data, second = (await create("second")).data;
  assert.deepEqual([group.conversationId, second.conversationId], ["conversation-group", "conversation-second"]);
  assert.equal((await create("group", { conversationId: "conversation-dm" })).error.code, "not_found");
  const listed = async from => (await call(from, "schedule_list", { limit: 20 })).data.map(item => item.id);
  assert.deepEqual(await listed("group"), [group.id]);
  assert.deepEqual((await listed("dm")).sort(), [group.id, second.id].sort());
  for (const name of ["schedule_cancel", "schedule_delete", "schedule_pause", "schedule_resume"]) assert.equal((await call("group", name, { id: second.id })).error.code, "not_found", name);
  assert.equal((await call("group", "schedule_set_enabled", { enabled: false })).error.code, "unavailable");
  assert.equal((await call("group", "schedule_pause", { id: group.id })).data.status, "paused");
  assert.equal((await call("dm", "schedule_cancel", { id: second.id })).data.status, "cancelled");
});
