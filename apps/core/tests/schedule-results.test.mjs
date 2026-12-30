// What a schedule sends when its run ends: only a real final answer, with the outcome in words instead of `partial`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { engineTransactionStores, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { createScheduleNotifier } from "../src/channels/notify.ts";
import { deliverSchedules } from "../src/followups/schedule-delivery.ts";
import { FollowupStore } from "../src/followups/store.ts";
import { ScheduleStore } from "../src/multi-agent/schedules.ts";
import { PersistentAgentStore } from "../src/multi-agent/store.ts";
import { proTransaction } from "../src/runtime/database.ts";
import { says, saysThenCalls, settleRun, withDatabase } from "./fixtures/settle-run.mjs";

const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "alice"), appId: parseId("app", "viper-pro") });
const start = Date.parse("2026-12-30T10:00:00.000Z");

/** Runs an agent's schedule once and returns the email it sends. */
async function agentSchedule(outcome) {
  const sent = [];
  await withDatabase("schedule-results", async db => {
    let clock = start;
    const inbox = new PersistentAgentStore(db, () => clock), schedules = new ScheduleStore(db, () => clock);
    const agent = await inbox.create(scope, { name: "Monitor", instructions: "Check." });
    await schedules.create(scope, agent.id, { name: "Harian", prompt: "Cek.", intervalMinutes: 60, notifyChannel: "email" });
    clock += 61 * 60_000;
    await schedules.enqueueDue(inbox, async () => ({ provider: "anthropic", model: "fixture" }));
    await inbox.enqueueNext();
    const [task] = await inbox.tasks(scope, agent.id);
    await settleRun(db, scope, { conversationId: agent.conversationId, runId: task.runId, at: clock, ...outcome });
    const notify = createScheduleNotifier({ accounts: { byActorId: async () => ({ id: "account" }), owner: async () => null },
      telegram: { connections: { get: async () => null } }, email: { emails: { send: async (_account, mail) => { sent.push(mail); } } } });
    await schedules.deliverCompleted(notify);
    await schedules.deliverCompleted(notify);
  });
  assert.equal(sent.length, 1, "sent once");
  return `${sent[0].subject}\n${sent[0].body}`;
}

/** Runs a conversation's recurring schedule once and returns the report it delivers. */
async function chatSchedule(outcome) {
  const sent = [];
  await withDatabase("schedule-results", async db => {
    let clock = start;
    const store = new FollowupStore(db, () => clock, () => {});
    const conversationId = parseId("conversation", "conversation-chat"), runId = parseId("run", "run-chat");
    await proTransaction(db, async tx => {
      const engine = engineTransactionStores(tx, "sqlite");
      assert.ok((await engine.conversations.create(scope, { id: conversationId, title: "chat", at: clock })).ok);
      assert.ok((await engine.runs.create(scope, { id: runId, conversationId, at: clock,
        events: [{ eventId: parseId("run_event", "run_event-chat"), type: "run.queued", occurredAt: clock, payload: {} }] })).ok);
    });
    await db.query("UPDATE viper_engine.runs SET status='running' WHERE id=$1", [runId]);
    await store.createSchedule(scope, { kind: "recurring", cron: "*/5 * * * *", timezone: "Asia/Jakarta", prompt: "Cek." });
    await db.query("UPDATE viper_pro.schedules SET target='email', recipient='owner@example.com'");
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [runId]);
    clock += 5 * 60_000;
    assert.equal(await store.enqueueDue(), 1);
    const { rows } = await db.query("SELECT run_id FROM viper_pro.followups");
    await settleRun(db, scope, { conversationId, runId: rows[0].run_id, at: clock, ...outcome });
    const delivery = { check: async () => {}, send: async (_scope, _destination, report) => { sent.push(report); } };
    await deliverSchedules(db, delivery, () => clock);
    await store.stop();
  });
  assert.equal(sent.length, 1, "sent once");
  return sent[0];
}

for (const [name, deliver] of [["an agent's schedule", agentSchedule], ["a chat's schedule", chatSchedule]]) {
  test(`${name}: a run cut off between tool calls does not send its last remark as the result`, async () => {
    const report = await deliver({ status: "partial", reason: "unknown_outcome", messages: [saysThenCalls("Sekarang saya kirim laporannya.")] });
    assert.doesNotMatch(report, /Sekarang saya kirim/);
    assert.match(report, /Hasil belum pasti/);
    assert.match(report, /tanpa jawaban akhir/);
  });

  test(`${name}: the outcome is in words, with its reason`, async () => {
    const partial = { status: "partial", messages: [says("LAPORAN")] };
    for (const [outcome, words] of [[{ ...partial, reason: "tool_failures" }, /Dijawab, ada langkah gagal/],
      [{ ...partial, reason: "token_limit" }, /Terhenti di batas/], [{ ...partial, reason: "something_new" }, /Selesai sebagian/],
      [{ ...partial, status: "completed", reason: "final_answer" }, /Selesai/]]) {
      const report = await deliver(outcome);
      assert.match(report, words);
      assert.match(report, /LAPORAN/);
      assert.doesNotMatch(report, /partial|completed/);
    }
  });
}

test("a failed scheduled run says so in words", async () => {
  const failed = { status: "failed", reason: "tool_failures", messages: [saysThenCalls("Saya coba lagi.")] };
  for (const report of [await agentSchedule(failed), await chatSchedule(failed)]) {
    assert.match(report, /Gagal/);
    assert.doesNotMatch(report, /failed|Saya coba lagi/);
  }
});
