import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerPartialAnswers } from "../src/usage/partial-answers.ts";
import { withDatabase } from "./fixtures/settle-run.mjs";

const OWNER = ["alice", "viper", "tenant"];

/** One settled run: its last message, then the closing event that names that message. */
async function seed(db, position, { run, status = "partial", reason, chat = "chat", calls = null, role = "assistant" }) {
  await db.query(`INSERT INTO viper_engine.runs (id,actor_id,app_id,tenant_key,conversation_id,status,created_at_ms,updated_at_ms)
    VALUES ($1,$2,$3,$4,$5,$6,1,2)`, [run, ...OWNER, chat, status]);
  await db.query(`INSERT INTO viper_engine.messages (id,actor_id,app_id,tenant_key,conversation_id,run_id,position,role,content,tool_calls,created_at_ms)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'[]',$9,2)`, [`answer-${run}`, ...OWNER, chat, run, position, role, calls]);
  await db.query(`INSERT INTO viper_engine.run_events (run_id,sequence,event_id,actor_id,app_id,tenant_key,conversation_id,type,occurred_at_ms,payload)
    VALUES ($1,1,$2,$3,$4,$5,$6,$7,2,$8)`, [run, `event-${run}`, ...OWNER, chat, `run.${status}`, JSON.stringify({ reason, messageId: `answer-${run}` })]);
  await db.query("UPDATE viper_engine.runs SET last_event_sequence = 1 WHERE id = $1", [run]);
}

test("the chat learns which answers came from a partial run and why, for its owner only", async () => {
  await withDatabase("partial-answers", async db => {
    const app = Fastify();
    registerPartialAnswers(app, db, async token => ["alice", "bob"].includes(token) ? { actorId: token, appId: "viper", tenantId: "tenant" } : undefined);
    const get = (chat = "chat", token = "alice") => app.inject({ url: `/api/pro/conversations/${chat}/partial-answers`,
      headers: token ? { authorization: `Bearer ${token}` } : {} });
    try {
      for (const chat of ["chat", "other"]) await db.query(`INSERT INTO viper_engine.conversations (id,actor_id,app_id,tenant_key,created_at_ms,updated_at_ms)
        VALUES ($1,$2,$3,$4,1,1)`, [chat, ...OWNER]);
      const runs = [{ run: "answered", reason: "tool_failures" }, { run: "unsure", reason: "unknown_outcome" }, { run: "limited", reason: "deadline_exceeded" },
        { run: "clean", status: "completed", reason: "final_answer" }, { run: "strange", reason: "something_new" },
        { run: "cut-off", reason: "unknown_outcome", calls: JSON.stringify([{ id: "c1", name: "deploy", arguments: {} }]) },
        { run: "elsewhere", reason: "tool_failures", chat: "other" }];
      for (const [index, run] of runs.entries()) await seed(db, index + 1, run);

      const response = await get();
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.headers["cache-control"], "private, no-store");
      assert.deepEqual(new Map(response.json().answers.map(item => [item.messageId, item.kind])),
        new Map([["answer-answered", "answered"], ["answer-unsure", "unconfirmed"], ["answer-limited", "limit"]]),
        "completed runs, unknown reasons, a remark before a cut-off call and other chats are left out");

      assert.deepEqual((await get("chat", "bob")).json(), { answers: [] });
      assert.deepEqual((await get("missing")).json(), { answers: [] });
      assert.equal((await get("chat", "")).statusCode, 401);
      await db.query("UPDATE viper_engine.conversations SET deleted_at_ms = 3 WHERE id = 'chat'");
      assert.deepEqual((await get()).json(), { answers: [] });
    } finally { await app.close(); }
  });
});
