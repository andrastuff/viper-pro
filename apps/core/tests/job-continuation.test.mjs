// job_start continueWith: the end of a background job wakes the conversation; a run that sees the outcome itself cancels the wake-up.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { engineTransactionStores, migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { openProDatabase, proTransaction } from "../src/runtime/database.ts";
import { upgradeSchema } from "../src/runtime/schema-upgrade.ts";
import { FollowupStore } from "../src/followups/store.ts";
import { JobManager } from "../src/jobs/manager.ts";
import { settleContinuation, startWithContinuation } from "../src/jobs/continuation.ts";

const scopeOf = actor => scopeFromAuthenticatedIdentity({ actorId: parseId("actor", actor), appId: parseId("app", "viper-pro") });
const until = async check => {
  for (let i = 0; i < 200; i++) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 50)); }
  assert.fail("timed out");
};

async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-jobcont-"));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  await migrateDatabase(db); await upgradeSchema(db, true);
  const store = new FollowupStore(db, Date.now, () => {}), jobs = new JobManager(root), scope = scopeOf("actor-a");
  const conversation = async id => {
    const conversationId = parseId("conversation", id), runId = parseId("run", `run-${id}`);
    await proTransaction(db, async tx => {
      const stores = engineTransactionStores(tx, "sqlite");
      assert.ok((await stores.conversations.create(scope, { id: conversationId, title: id, at: Date.now() })).ok);
      assert.ok((await stores.runs.create(scope, { id: runId, conversationId, at: Date.now(),
        events: [{ eventId: parseId("run_event", `run_event-${id}`), type: "run.queued", occurredAt: Date.now(), payload: {} }] })).ok);
    });
    await db.query("UPDATE viper_engine.runs SET status='running' WHERE id=$1", [runId]);
    return { conversationId, runId };
  };
  const cleanup = async () => { await jobs.close(); await store.stop(); await db.end(); await fs.rm(root, { recursive: true, force: true }); };
  return { db, store, jobs, scope, conversation, cleanup, context: { followups: store, scope } };
}

test("the end of the job makes the follow-up due in the calling conversation, once that run has ended", { timeout: 60000 }, async () => {
  const { db, store, jobs, scope, conversation, cleanup, context } = await setup();
  try {
    const { conversationId, runId } = await conversation("conversation-one"); await conversation("conversation-two");
    const started = await startWithContinuation(jobs, context, { kind: "shell", command: "sleep 1; exit 3", label: "uji" }, "Laporkan hasil tes.", runId);
    const [pending] = await store.list(scope);
    assert.equal(pending.conversationId, conversationId);
    assert.ok(Date.parse(pending.dueAt) > Date.now() + 3_600_000, "until then only the fallback after the job timeout");
    const due = await until(async () => { const [row] = await store.list(scope); return Date.parse(row.dueAt) <= Date.now() && row; });
    assert.match(due.prompt, new RegExp(`${started.jobId} \\(uji\\) ended: failed, exit code 3`)); assert.match(due.prompt, /Laporkan hasil tes\./);
    assert.equal(await store.enqueueDue(), 0, "waits for the calling run");
    await db.query("UPDATE viper_engine.runs SET status='completed' WHERE id=$1", [runId]);
    assert.equal(await store.enqueueDue(), 1);
    const status = await jobs.status(started.jobId);
    assert.deepEqual(await settleContinuation(context, status.followupId, status.state), {}, "the continuation run itself cancels nothing");
  } finally { await cleanup(); }
});

test("a run that sees the outcome itself cancels the wake-up; a running job keeps it; other users cannot touch it", { timeout: 60000 }, async () => {
  const { store, jobs, scope, conversation, cleanup, context } = await setup();
  try {
    const { runId } = await conversation("conversation-one");
    const slow = await startWithContinuation(jobs, context, { kind: "shell", command: "sleep 30" }, "Lanjutkan.", runId);
    const running = await jobs.status(slow.jobId);
    assert.deepEqual(await settleContinuation(context, running.followupId, running.state), {});
    await jobs.cancel(slow.jobId); const ended = await jobs.finished(slow.jobId);
    assert.deepEqual(await settleContinuation({ followups: store, scope: scopeOf("actor-b") }, ended.followupId, ended.state), {});
    assert.match((await settleContinuation(context, ended.followupId, ended.state)).continuationCancelled, /Lanjutkan\./);
    assert.equal((await store.list(scope))[0].status, "cancelled");
  } finally { await cleanup(); }
});

test("a job that cannot start leaves no wake-up behind", { timeout: 60000 }, async () => {
  const { store, jobs, scope, conversation, cleanup, context } = await setup();
  try {
    const { runId } = await conversation("conversation-one");
    await assert.rejects(startWithContinuation(jobs, context, { kind: "shell", command: "true", cwd: "tidak-ada" }, "Lanjutkan.", runId));
    assert.equal((await store.list(scope))[0].status, "cancelled");
  } finally { await cleanup(); }
});
