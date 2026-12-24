// A gated recurring schedule only starts a run (and spends tokens) after a host script drops its wake file.
import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { engineTransactionStores, migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { fileScheduleGate } from "../src/followups/schedule-gate.ts";
import { FollowupStore } from "../src/followups/store.ts";
import { openProDatabase, proTransaction } from "../src/runtime/database.ts";
import { upgradeSchema } from "../src/runtime/schema-upgrade.ts";

test("a gated schedule runs once per wake file; ungated schedules are unaffected", async () => {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "gate-")), gates = path.join(root, ".viper", "state", "schedule-gates");
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  const clock = { now: Date.parse("2026-11-27T10:00:00.000Z") };
  const store = new FollowupStore(db, () => clock.now, () => {}, fileScheduleGate(root));
  try {
    await migrateDatabase(db); await upgradeSchema(db, true);
    const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "actor-gate"), appId: parseId("app", "viper-pro") });
    const conversationId = parseId("conversation", "conversation-gate"), runId = parseId("run", "run-gate");
    await proTransaction(db, async tx => {
      const stores = engineTransactionStores(tx, "sqlite");
      assert.ok((await stores.conversations.create(scope, { id: conversationId, title: "gate", at: clock.now })).ok);
      assert.ok((await stores.runs.create(scope, { id: runId, conversationId, at: clock.now,
        events: [{ eventId: parseId("run_event", "run_event-gate"), type: "run.queued", occurredAt: clock.now, payload: {} }] })).ok);
    });
    await db.query("UPDATE viper_engine.runs SET status='running' WHERE id=$1", [runId]);
    const { id } = await store.createSchedule(scope, { kind: "recurring", cron: "*/5 * * * *", timezone: "Asia/Jakarta", prompt: "Cek temuan." });
    const finish = () => db.query("UPDATE viper_engine.runs SET status='completed'");
    const tick = async () => { clock.now += 5 * 60_000; return store.enqueueDue(); };
    await finish();
    assert.equal(await tick(), 1, "no gate directory: runs as before");
    await finish();

    const wake = path.join(gates, id, "wake");
    await mkdir(path.dirname(wake), { recursive: true });
    assert.equal(await tick(), 0); assert.equal(await tick(), 0);
    assert.equal((await store.schedules.list(scope, 10))[0].status, "active", "suppressed, not paused");

    await writeFile(wake, "");
    assert.equal(await tick(), 1, "wake file starts one run");
    await assert.rejects(access(wake), { code: "ENOENT" });
    await finish();
    assert.equal(await tick(), 0, "consumed");
  } finally { await store.stop(); await db.end(); await rm(root, { recursive: true, force: true }); }
});
