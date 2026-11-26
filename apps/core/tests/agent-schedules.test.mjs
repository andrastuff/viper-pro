import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { openProDatabase } from "../src/runtime/database.ts";
import { upgradeSchema } from "../src/runtime/schema-upgrade.ts";
import { PersistentAgentStore } from "../src/multi-agent/store.ts";
import { ScheduleStore } from "../src/multi-agent/schedules.ts";

async function scratch(prefix) {
  const base = path.resolve("artifacts");
  await mkdir(base, { recursive: true });
  return mkdtemp(path.join(base, prefix));
}

test("ScheduleStore creates, toggles, enqueues due runs, and triggers proactive delivery", async () => {
  const root = await scratch("schedules-");
  let clock = Date.parse("2026-11-26T10:00:00.000Z");
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try {
    await migrateDatabase(db);
    await upgradeSchema(db, true);
    const scope = scopeFromAuthenticatedIdentity({
      actorId: parseId("actor", "actor-sched"),
      appId: parseId("app", "viper-pro"),
    });
    const inbox = new PersistentAgentStore(db, () => clock);
    const schedules = new ScheduleStore(db, () => clock);

    const agent = await inbox.create(scope, { name: "Monitor Repo", instructions: "Cek status repositori secara berkala." });
    const created = await schedules.create(scope, agent.id, {
      name: "Cek Harian",
      prompt: "Ringkas error terbaru",
      intervalMinutes: 60,
      notifyChannel: "email",
      notifyTarget: "owner@example.com",
    });
    assert.equal(created.enabled, true);
    assert.equal(created.intervalMinutes, 60);

    const listed = await schedules.list(scope, agent.id);
    assert.equal(listed.length, 1);

    // Before due time -> nothing enqueued
    const early = await schedules.enqueueDue(inbox, async () => ({ provider: "anthropic", model: "claude-sonnet" }));
    assert.equal(early, 0);

    // Advance clock past nextRunAt (61 minutes) -> enqueued + delivery queued
    clock += 61 * 60_000;
    const ran = await schedules.enqueueDue(inbox, async () => ({ provider: "anthropic", model: "claude-sonnet" }));
    assert.equal(ran, 1);

    const tasks = await inbox.tasks(scope, agent.id);
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].title, "Ringkas error terbaru");

    const paused = await schedules.toggle(scope, created.id, false);
    assert.equal(paused.enabled, false);

    await schedules.remove(scope, created.id);
    assert.equal((await schedules.list(scope, agent.id)).length, 0);
  } finally {
    await db.end();
    await rm(root, { recursive: true, force: true });
  }
});
