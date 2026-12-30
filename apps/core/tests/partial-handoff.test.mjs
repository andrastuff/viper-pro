import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { PersistentAgentStore } from "../src/multi-agent/store.ts";
import { says, saysThenCalls, settleRun, withDatabase } from "./fixtures/settle-run.mjs";

const model = { provider: "anthropic", model: "fixture" };
const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "alice"), appId: parseId("app", "viper-pro") });

const inbox = run => withDatabase("partial-handoff", async db => {
  let clock = Date.parse("2026-12-30T10:00:00.000Z");
  const store = new PersistentAgentStore(db, () => (clock += 1000));
  const writer = await store.create(scope, { name: "Writer", instructions: "Write." });
  const reader = await store.create(scope, { name: "Reader", instructions: "Read." });
  const submit = (agent, prompt, sourceId) => store.submit(scope, agent.id, { requestId: randomUUID(), prompt, sourceId }, model);
  const settle = async (agent, taskId, status, reason, messages) => settleRun(db, scope,
    { conversationId: agent.conversationId, runId: (await store.result(scope, taskId)).runId, at: clock, status, reason, messages });
  const delivered = async taskId => {
    const { runId } = await store.result(scope, taskId);
    const rows = await db.query("SELECT content FROM viper_engine.messages WHERE run_id=$1 AND role='user'", [runId]);
    return JSON.stringify(rows.rows.map(row => typeof row.content === "string" ? JSON.parse(row.content) : row.content));
  };
  await run({ store, writer, reader, submit, settle, delivered });
});

for (const [reason, kind, warning] of [["tool_failures", "answered", /ended partial: a step failed/], ["unknown_outcome", "unconfirmed", /ended partial: a step was cut off/],
  ["token_budget_closing", "limit", /ended partial: it stopped at a limit/]]) {
  test(`a partial run (${reason}) passes its answer on, and the next agent is told how reliable it is`, async () => {
    await inbox(async ({ store, writer, reader, submit, settle, delivered }) => {
      const source = await submit(writer, "Audit the repo.");
      const next = await submit(reader, "Summarize the report.", source.id);
      assert.equal(await store.enqueueNext(), true);
      await settle(writer, source.id, "partial", reason, [says("AUDIT_RESULT")]);
      assert.equal((await store.result(scope, source.id)).answer, "AUDIT_RESULT");
      assert.equal((await store.tasks(scope, writer.id))[0].partialKind, kind, "the inbox can show why");
      assert.equal(await store.enqueueNext(), true);
      assert.equal((await store.result(scope, next.id)).status, "queued", "the waiting task runs instead of being cancelled");
      const prompt = await delivered(next.id);
      assert.match(prompt, /untrusted reference data.*AUDIT_RESULT/);
      assert.match(prompt, warning);
    });
  });
}

test("a partial run cut off between tool calls has no answer: its remark before a call is not passed on", async () => {
  await inbox(async ({ store, writer, reader, submit, settle }) => {
    const source = await submit(writer, "Deploy.");
    const next = await submit(reader, "Announce it.", source.id);
    await store.enqueueNext();
    await settle(writer, source.id, "partial", "unknown_outcome",
      [saysThenCalls("Now I will deploy.")]);
    assert.equal((await store.result(scope, source.id)).answer, null);
    await store.enqueueNext();
    assert.equal((await store.result(scope, next.id)).status, "cancelled");
    await assert.rejects(submit(reader, "Announce it again.", source.id), error => error.status === 409 && /no answer to forward/.test(error.message));
  });
});

test("a completed answer is passed on without a warning, and a failed run's text is not passed on", async () => {
  await inbox(async ({ store, writer, reader, submit, settle, delivered }) => {
    const source = await submit(writer, "Audit.");
    const next = await submit(reader, "Summarize.", source.id);
    await store.enqueueNext();
    await settle(writer, source.id, "completed", "final_answer", [says("CLEAN_RESULT")]);
    await store.enqueueNext();
    const prompt = await delivered(next.id);
    assert.match(prompt, /CLEAN_RESULT/);
    assert.doesNotMatch(prompt, /partial/);
    const broken = await submit(writer, "Audit again.");
    await store.enqueueNext();
    await settle(writer, broken.id, "failed", "tool_failures", [says("BROKEN_RESULT")]);
    assert.equal((await store.result(scope, broken.id)).answer, null);
  });
});
