import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { defaultDreamingSettings, dreamingSettingsSchema, dreamCandidateSchema } from "../src/dreaming/contracts.ts";
import { mayRunDreaming, privateDreamingKey } from "../src/dreaming/access.ts";
import { activeDreamWindow } from "../src/dreaming/window.ts";
import { evaluateDreamingGate } from "../src/dreaming/gate.ts";

const schedule = { timezone: "Asia/Jakarta", startTime: "02:00", endTime: "05:00", daysOfWeek: [6], minIdleMinutes: 15 };
const access = { scope: { appId: "viper-pro", actorId: "a", tenantId: "t1" }, operator: false, canReadWorkspace: true, workspaceId: "repo" };
const model = { provider: "ollama", model: "local" };
const settings = { contractVersion: 1, revision: 0, enabled: true, mode: "personal", schedule, maxTokensPerRun: 8_000, model };
const consent = { ...model, backgroundAllowed: true, hardOutputLimit: true };
const ms = Date.parse;

test("settings reject implicit provider, unknown authority, invalid timezone and unbounded budgets", () => {
  for (const mode of ["personal", "installation_audit"]) {
    assert.equal(defaultDreamingSettings(mode, "Asia/Jakarta").enabled, false);
  }
  assert.equal(dreamingSettingsSchema.safeParse(settings).success, true);
  for (const invalid of [
    { ...settings, model: null }, { ...settings, operator: true }, { ...settings, maxTokensPerRun: 8001 },
    { ...settings, schedule: { ...schedule, timezone: "GMT+7" } },
    { ...settings, schedule: { ...schedule, endTime: schedule.startTime } },
    { ...settings, schedule: { ...schedule, daysOfWeek: [1, 1] } },
  ]) assert.equal(dreamingSettingsSchema.safeParse(invalid).success, false);
});

test("private and operator authorization remain distinct, including tenant and model changes", () => {
  assert.equal(mayRunDreaming(access, settings, consent), true);
  assert.equal(mayRunDreaming({ ...access, canReadWorkspace: false }, settings, consent), false);
  assert.equal(mayRunDreaming(access, settings, { ...consent, hardOutputLimit: false }), false);
  assert.equal(mayRunDreaming(access, settings, { ...consent, model: "other" }), false);
  assert.equal(mayRunDreaming(access, { ...settings, mode: "installation_audit" }), false);
  assert.equal(mayRunDreaming({ ...access, operator: true }, { ...settings, mode: "installation_audit" }), true);
  assert.notEqual(privateDreamingKey(access), privateDreamingKey({ ...access, scope: { ...access.scope, tenantId: "t2" } }));
});

test("window follows the day it started and closes at the exclusive boundary", () => {
  const overnight = { ...schedule, startTime: "23:00", endTime: "02:00" };
  const window = activeDreamWindow(overnight, ms("2026-11-28T17:30:00Z"));
  assert.deepEqual(window, { key: "2026-11-28", startsAt: ms("2026-11-28T16:00:00Z"), endsAt: ms("2026-11-28T19:00:00Z") });
  assert.equal(activeDreamWindow(overnight, window.endsAt), null);
});

test("DST resolves skipped minutes forward and repeated minutes to the first occurrence", () => {
  const spring = { ...schedule, timezone: "America/New_York", daysOfWeek: [0], startTime: "02:30", endTime: "04:00" };
  const fall = { ...spring, startTime: "01:30", endTime: "02:30" };
  assert.equal(activeDreamWindow(spring, ms("2026-03-08T07:10:00Z")).startsAt, ms("2026-03-08T07:00:00Z"));
  assert.equal(activeDreamWindow({ ...spring, endTime: "02:45" }, ms("2026-03-08T07:10:00Z")), null);
  assert.equal(activeDreamWindow(fall, ms("2026-11-01T06:35:00Z")).startsAt, ms("2026-11-01T05:30:00Z"));
});

test("gate prioritizes foreground activity and does not allocate a second window slot", () => {
  const now = ms("2026-11-27T19:00:00Z");
  const input = { access, settings, consent, now, allocatedSlots: () => 0, activity: { foregroundActive: false, lastForegroundAt: null } };
  assert.equal(evaluateDreamingGate(input).allowed, true);
  assert.deepEqual(evaluateDreamingGate({ ...input, activity: { ...input.activity, foregroundActive: true } }), { allowed: false, reason: "foreground_active" });
  assert.deepEqual(evaluateDreamingGate({ ...input, activity: { ...input.activity, lastForegroundAt: now - 1_000 } }), { allowed: false, reason: "idle_not_reached" });
  assert.deepEqual(evaluateDreamingGate({ ...input, allocatedSlots: () => 1 }), { allowed: false, reason: "quota_exhausted" });
  assert.deepEqual(evaluateDreamingGate({ ...input, now: now + 3 * 60 * 60_000 }), { allowed: false, reason: "outside_window" });
});

test("synthetic baseline measures the no-Dreaming proposal path and rejects candidates without evidence", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/dreaming/baseline.json", import.meta.url), "utf8"));
  for (const item of fixture.cases) {
    assert.ok(item.evidence.every(id => fixture.sources[id]), `unresolved fixture evidence: ${item.id}`);
  }
  const expected = fixture.cases.filter(item => item.expected !== "none");
  const correct = expected.filter(item => item.baseline === item.expected);
  assert.equal(expected.length, 4);
  assert.equal(correct.length, 0);
  assert.equal(fixture.cases.filter(item => item.expected === "none" && item.baseline !== "none").length, 0);
  assert.equal(dreamCandidateSchema.safeParse({
    id: "candidate", runId: "run", kind: "preference", action: "propose", summary: "Use tests", evidence: [], revision: 0, state: "pending",
  }).success, false);
});
