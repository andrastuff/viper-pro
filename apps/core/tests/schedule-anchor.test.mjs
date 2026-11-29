import assert from "node:assert/strict";
import test from "node:test";
import { nextAnchored } from "../src/multi-agent/schedules.ts";

const DAY = 1440, min = 60_000;
const at = (iso) => Date.parse(iso);

test("anchored schedule keeps 08:00 grid despite late execution", () => {
  const next = nextAnchored("2026-12-01T01:00:00.000Z", DAY, at("2026-12-01T01:07:00.000Z"));
  assert.equal(new Date(next).toISOString(), "2026-12-02T01:00:00.000Z");
});

test("anchored schedule skips missed slots after downtime", () => {
  const next = nextAnchored("2026-12-01T01:00:00.000Z", DAY, at("2026-12-04T05:00:00.000Z"));
  assert.equal(new Date(next).toISOString(), "2026-12-05T01:00:00.000Z");
});

test("exact due time moves a full interval ahead; invalid date falls back to now+interval", () => {
  assert.equal(nextAnchored("2026-12-01T01:00:00.000Z", 60, at("2026-12-01T01:00:00.000Z")), at("2026-12-01T02:00:00.000Z"));
  assert.equal(nextAnchored("bad", 10, 1000), 1000 + 10 * min);
});
