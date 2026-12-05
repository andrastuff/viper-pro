import assert from "node:assert/strict";
import { test } from "node:test";
import { nextCronRun, parseOnceRun } from "../src/followups/schedule-clock.ts";

const next = (cron, zone, after) => new Date(nextCronRun(cron, zone, Date.parse(after))).toISOString();

test("daily schedules, intervals, names and leap days use their selected zone", () => {
  assert.equal(next("0 5 * * *", "Asia/Jakarta", "2026-12-03T22:00:00Z"), "2026-12-04T22:00:00.000Z");
  assert.equal(next("*/15 10-11 * DEC MON-FRI", "Asia/Jakarta", "2026-12-04T03:04:00Z"), "2026-12-04T03:15:00.000Z");
  assert.equal(next("0 0 29 2 *", "UTC", "2028-03-01T00:00:00Z"), "2032-02-29T00:00:00.000Z");
  assert.throws(() => next("0 0 31 2 *", "UTC", "2026-12-03T00:00:00Z"), /eight years/);
  assert.throws(() => next("*/0 * * * *", "UTC", "2026-12-03T00:00:00Z"), /range/);
});

test("DST gaps are skipped and repeated wall times fire once", () => {
  assert.equal(next("30 2 * * *", "America/Los_Angeles", "2026-03-08T08:00:00Z"), "2026-03-09T09:30:00.000Z");
  assert.equal(next("30 1 * * *", "America/Los_Angeles", "2026-11-01T08:00:00Z"), "2026-11-01T08:30:00.000Z");
  assert.equal(next("30 1 * * *", "America/Los_Angeles", "2026-11-01T08:30:00Z"), "2026-11-02T09:30:00.000Z");
  assert.throws(() => parseOnceRun("2026-03-08T02:30", "America/Los_Angeles"), /does not exist/);
  assert.equal(new Date(parseOnceRun("2026-11-01T01:30-08:00", "America/Los_Angeles")).toISOString(), "2026-11-01T09:30:00.000Z");
});
