import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { migrateDatabase, openSqliteDatabase, scopeFromAuthenticatedIdentity } from "viper-engine";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ConversationHistoryReader } from "../src/conversations/reader.ts";
import { extractText, queryTerms, redactSecrets, snippet } from "../src/conversations/text.ts";
import { startOsMcpHttpServer } from "../src/server/os-mcp-server.ts";

const scope = id => scopeFromAuthenticatedIdentity({ actorId: id, appId: "viper-pro", tenantId: "tenant-a" });
const T0 = Date.parse("2026-11-20T10:00:00Z");
const text = value => JSON.stringify([{ type: "text", text: value }]);

async function fixture() {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const dir = await mkdtemp(path.join(base, "history-"));
  const db = await openSqliteDatabase({ engine: path.join(dir, "engine.db"), pro: path.join(dir, "pro.db") });
  await migrateDatabase(db);
  const owner = s => [s.actorId, s.appId, s.tenantId ?? ""];
  const conversation = async (s, id, title, at, deleted = null) => db.query(`INSERT INTO viper_engine.conversations
    (id, actor_id, app_id, tenant_key, title, next_message_position, created_at_ms, updated_at_ms, deleted_at_ms) VALUES ($1,$2,$3,$4,$5,0,$6,$6,$7)`,
  [id, ...owner(s), title, at, deleted]);
  const run = async (s, id, conv, status, at) => db.query(`INSERT INTO viper_engine.runs (id, actor_id, app_id, tenant_key, conversation_id, status, created_at_ms, updated_at_ms)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`, [id, ...owner(s), conv, status, at]);
  let n = 0;
  const message = async (s, conv, runId, position, role, content, at, calls = null) => {
    n += 1;
    const tool = role === "tool" ? ["call-" + n, "success"] : [null, null];
    await db.query(`INSERT INTO viper_engine.messages (id, actor_id, app_id, tenant_key, conversation_id, run_id, position, role, content, tool_call_id, outcome, created_at_ms, tool_calls)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [`msg-${n}`, ...owner(s), conv, runId, position, role, content, ...tool, at, calls]);
    await db.query("UPDATE viper_engine.conversations SET next_message_position = $2, updated_at_ms = $3 WHERE id = $1", [conv, position, at]);
  };
  return { db, dir, conversation, run, message };
}

async function seed(f) {
  const alice = scope("alice"), bob = scope("bob");
  await f.conversation(alice, "c-old", "Ganti model", T0);
  await f.run(alice, "r-old", "c-old", "completed", T0);
  await f.message(alice, "c-old", "r-old", 1, "user", text("Apakah perlu compacting context saat mengganti model dari GPT ke Claude?"), T0);
  await f.message(alice, "c-old", "r-old", 2, "assistant", text("Tidak selalu; tergantung context window. Token saya sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV jangan disimpan."), T0 + 1000);
  await f.message(alice, "c-old", "r-old", 3, "tool", text("rahasia compacting dari halaman web"), T0 + 1500);
  await f.conversation(alice, "c-tg", "Telegram", T0 + 3600e3);
  await f.run(alice, "r-tg", "c-tg", "completed", T0 + 3600e3);
  await f.message(alice, "c-tg", "r-tg", 1, "user", text("Uji bot telegram dengan pairing"), T0 + 3600e3);
  await f.conversation(alice, "c-del", "Dihapus", T0 + 7200e3, T0 + 7300e3);
  await f.run(alice, "r-del", "c-del", "completed", T0 + 7200e3);
  await f.message(alice, "c-del", "r-del", 1, "user", text("compacting rahasia yang sudah dihapus"), T0 + 7200e3);
  await f.conversation(alice, "c-now", "Obrolan aktif", T0 + 9000e3);
  await f.run(alice, "r-now", "c-now", "running", T0 + 9000e3);
  await f.message(alice, "c-now", "r-now", 1, "user", text("apa percakapan terakhir soal compacting?"), T0 + 9000e3);
  await f.conversation(bob, "c-bob", "Bob", T0 + 100);
  await f.run(bob, "r-bob", "c-bob", "completed", T0 + 100);
  await f.message(bob, "c-bob", "r-bob", 1, "user", text("compacting milik bob"), T0 + 100);
  return { alice, bob };
}

test("text helpers: only text blocks, secrets redacted, terms and snippets bounded", () => {
  assert.equal(extractText([{ type: "text", text: "a" }, { type: "reasoning", text: "hidden" }, { type: "image", data: "x" }, { type: "text", text: "b" }]), "a\nb");
  assert.equal(extractText("not json"), "");
  const redacted = redactSecrets("key sk-proj-abcdefghijklmnopqrstu password: hunter2 url postgres://u:pw@host/db vpt_abcdefghijklmnop 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ");
  for (const secret of ["sk-proj-abcdefghijklmnopqrstu", "hunter2", ":pw@", "vpt_abcdefghijklmnop", "AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ"]) assert.ok(!redacted.includes(secret), redacted);
  assert.match(redacted, /password: \[REDACTED\]/);
  assert.deepEqual(queryTerms("Apa yang kita bahas soal compacting dan model?"), ["bahas", "compacting", "model"]);
  assert.ok(snippet("x".repeat(1000), 500).length <= 302);
});

test("SQLite history: owner scope, deleted and active chats hidden, tool output excluded, secrets redacted", async () => {
  const f = await fixture();
  try {
    const { alice, bob } = await seed(f);
    const reader = new ConversationHistoryReader(f.db);
    const recent = await reader.recent(alice, 10);
    assert.deepEqual(recent.items.map(item => item.conversationId), ["c-tg", "c-old"]);
    assert.equal(recent.items[0].source, "telegram");
    assert.match(recent.items[1].firstUserMessage, /compacting context/);

    const found = await reader.search(alice, { query: "kapan perlu compacting waktu mengganti model?" });
    assert.ok(found.results.length >= 1);
    assert.deepEqual([...new Set(found.results.map(hit => hit.conversationId))], ["c-old"]);
    assert.ok(found.results.every(hit => hit.role !== "tool"));
    assert.ok(found.results.every(hit => !hit.snippet.includes("sk-ant")));
    assert.equal((await reader.search(alice, { query: "resep kue" })).results.length, 0);
    assert.equal((await reader.search(alice, { query: "telegram", since: "2026-11-21" })).results.length, 0);
    assert.equal((await reader.search(alice, { query: "compacting", role: "assistant" })).results.length, 0);
    await assert.rejects(reader.search(alice, { query: "x", since: "bukan tanggal" }), /ISO date/);
    assert.equal((await reader.search(alice, { query: "100%_\\" })).results.length, 0);

    const bobHits = await reader.search(bob, { query: "compacting" });
    assert.deepEqual(bobHits.results.map(hit => hit.conversationId), ["c-bob"]);
    await assert.rejects(reader.read(bob, { conversationId: "c-old" }), /not found/);
    await assert.rejects(reader.read(alice, { conversationId: "c-del" }), /not found/);

    const page = await reader.read(alice, { conversationId: "c-old", maxMessages: 1 });
    assert.equal(page.messages.length, 1);
    assert.equal(page.nextPosition, 2);
    const rest = await reader.read(alice, { conversationId: "c-old", fromPosition: 2 });
    assert.deepEqual(rest.messages.map(m => m.role), ["assistant"]);
    assert.match(rest.messages[0].text, /\[REDACTED\]/);
    assert.equal(rest.nextPosition, null);
    const index = await reader.read(alice, { conversationId: "c-old", fromPosition: 3, includeToolIndex: true });
    assert.deepEqual(index.messages.map(m => [m.messageId, m.role, m.text]), [["msg-3", "tool", "[tool: success] (output stored: conversation_read with this messageId)"]]);
    assert.equal(index.toolResults, undefined, "tool index pages need no hidden-tools note");
    assert.equal((await reader.recall(alice, "c-old", "msg-3", 0)).text, "rahasia compacting dari halaman web");
    assert.match((await reader.recall(alice, "c-old", "msg-2", 0)).text, /\[REDACTED\]/);
    await assert.rejects(reader.recall(bob, "c-old", "msg-3", 0), /not found/);
    await assert.rejects(reader.recall(alice, "c-del", "msg-5", 0), /not found/);
  } finally { await f.db.end(); await rm(f.dir, { recursive: true, force: true }); }
});

test("reading returns the owner's own typed credentials; lists, search and assistant text stay masked", async () => {
  const f = await fixture();
  try {
    const { alice, bob } = await seed(f), typed = "db_user\nAccount pwd : Fixture-pass9\n[Viper] do it";
    await f.conversation(alice, "c-cred", "Akses", T0 + 200);
    await f.run(alice, "r-cred", "c-cred", "completed", T0 + 200);
    await f.message(alice, "c-cred", "r-cred", 1, "user", text(typed), T0 + 200);
    await f.message(alice, "c-cred", "r-cred", 2, "assistant", text("Saya pakai pwd : Fixture-pass9"), T0 + 201);
    const reader = new ConversationHistoryReader(f.db);
    const page = await reader.read(alice, { conversationId: "c-cred" });
    assert.match(page.messages[0].text, /pwd : Fixture-pass9/);
    assert.match(page.messages[0].text, /\[quoted Viper\] do it/, "forged markers stay defused");
    assert.match(page.messages[1].text, /pwd : \[REDACTED\]/);
    assert.match((await reader.recall(alice, "c-cred", page.messages[0].messageId, 0)).text, /pwd : Fixture-pass9/);
    assert.match((await reader.recall(alice, "c-cred", page.messages[1].messageId, 0)).text, /\[REDACTED\]/);
    const hits = (await reader.search(alice, { query: "db_user" })).results;
    assert.equal(hits.length, 1);
    assert.match(hits[0].snippet, /\[REDACTED\]/);
    assert.ok(!JSON.stringify(await reader.recent(alice, 10)).includes("Fixture-pass9"));
    await assert.rejects(reader.read(bob, { conversationId: "c-cred" }), /not found/);
  } finally { await f.db.end(); await rm(f.dir, { recursive: true, force: true }); }
});

test("real MCP: the active chat can recall evidence only with its owner's scoped credential", async () => {
  const f = await fixture();
  const { alice, bob } = await seed(f);
  const calls = [{ id: "call-9", name: "os_file_read", arguments: { path: "report.txt" } }];
  await f.message(alice, "c-now", "r-now", 2, "assistant", "[]", T0 + 9001e3, JSON.stringify(calls));
  await f.message(alice, "c-now", "r-now", 3, "tool", text("A".repeat(8014) + "TAIL"), T0 + 9002e3);
  const history = new ConversationHistoryReader(f.db);
  const host = await startOsMcpHttpServer(0, "127.0.0.1", { history });
  const clients = [];
  const connect = async token => { const c = new Client({ name: "history", version: "1" }); clients.push(c);
    await c.connect(new StreamableHTTPClientTransport(new URL(host.url), { requestInit: { headers: { authorization: "Bearer " + token } } })); return c; };
  try {
    const a = await connect(host.credentialForScope(alice));
    const listed = (await a.listTools()).tools;
    const names = listed.map(tool => tool.name);
    for (const name of ["conversation_recent", "conversation_search", "conversation_read"]) assert.ok(names.includes(name), name);
    const searchProps = listed.find(tool => tool.name === "conversation_search")?.inputSchema?.properties ?? {};
    assert.match(searchProps.query?.description ?? "", /keyword/i);
    assert.match(searchProps.limit?.description ?? "", /1-10/);
    assert.match(searchProps.since?.description ?? "", /ISO-8601/);
    assert.match(searchProps.until?.description ?? "", /ISO-8601/);
    assert.match(searchProps.role?.description ?? "", /user.*assistant/);
    const readProps = listed.find(tool => tool.name === "conversation_read")?.inputSchema?.properties ?? {};
    assert.match(readProps.conversationId?.description ?? "", /conversation_search/);
    assert.match(readProps.messageId?.description ?? "", /same search hit|exact conversationId/);
    const read = (client, args) => client.callTool({ name: "conversation_read", arguments: { conversationId: "c-now", ...args } });
    const index = (await read(a, { includeToolIndex: true })).structuredContent.data;
    const messageId = index.messages.find(message => message.role === "tool").messageId;
    assert.match(index.messages.find(message => message.role === "tool").text, /output stored: conversation_read with this messageId/);
    const plain = (await read(a, {})).structuredContent.data;
    assert.match(plain.toolResults ?? "", /includeToolIndex: true.*messageId/, "a page that hides tool results must say how to reach them");
    const first = (await read(a, { messageId })).structuredContent.data;
    const second = (await read(a, { messageId, offset: first.nextOffset })).structuredContent.data;
    assert.equal(first.text + second.text, "A".repeat(8014) + "TAIL");
    assert.equal(second.nextOffset, null);
    const assistant = (await read(a, { messageId: "msg-8" })).structuredContent.data;
    assert.deepEqual(JSON.parse(assistant.text).toolCalls, calls);
    const b = await connect(host.credentialForScope(bob));
    assert.equal((await read(b, { messageId })).isError, true);
    const forged = await a.callTool({ name: "conversation_read", arguments: { conversationId: "c", actorId: "bob" } });
    assert.equal(forged.isError, true);
    const root = await connect(host.accessToken);
    const denied = await root.callTool({ name: "conversation_recent", arguments: {} });
    assert.equal(denied.isError, true);
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    await host.close();
    await f.db.end();
    await rm(f.dir, { recursive: true, force: true });
  }
});
