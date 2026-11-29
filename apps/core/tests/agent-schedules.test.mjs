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

test("a schedule with startAt first runs at that time and keeps the daily grid after a late run", async () => {
  const root = await scratch("schedules-");
  let clock = Date.parse("2026-11-26T10:00:00.000Z");
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try {
    await migrateDatabase(db);
    await upgradeSchema(db, true);
    const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "actor-sched2"), appId: parseId("app", "viper-pro") });
    const inbox = new PersistentAgentStore(db, () => clock);
    const schedules = new ScheduleStore(db, () => clock);
    const agent = await inbox.create(scope, { name: "Briefing", instructions: "Susun briefing pagi." });
    const model = async () => ({ provider: "anthropic", model: "claude-sonnet" });

    const created = await schedules.create(scope, agent.id, { name: "Pagi", prompt: "briefing", intervalMinutes: 1440, startAt: "2026-11-27T08:00:00+07:00" });
    assert.equal(created.nextRunAt, "2026-11-27T01:00:00.000Z");

    clock = Date.parse("2026-11-27T00:59:00.000Z");
    assert.equal(await schedules.enqueueDue(inbox, model), 0); // not yet 08:00 WIB

    clock = Date.parse("2026-11-27T01:07:00.000Z"); // runs 7 minutes late
    assert.equal(await schedules.enqueueDue(inbox, model), 1);
    const [after] = await schedules.list(scope, agent.id);
    assert.equal(after.nextRunAt, "2026-11-28T01:00:00.000Z"); // still 08:00 WIB, no drift

    const past = await schedules.create(scope, agent.id, { name: "Lampau", prompt: "x", intervalMinutes: 60, startAt: "2020-01-01T00:00:00Z" });
    assert.equal(past.nextRunAt, new Date(clock + 60 * 60_000).toISOString()); // a past startAt is ignored
  } finally {
    await db.end();
    await rm(root, { recursive: true, force: true });
  }
});
