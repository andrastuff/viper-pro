import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { hostLocalClock } from "../src/runtime/os-clock.ts";

test("live clock matches the local date and round-trips to UTC", () => {
  const at = new Date();
  const clock = hostLocalClock(at);
  assert.equal(clock.timezone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal(Date.parse(clock.localTime), Math.floor(at.getTime() / 1000) * 1000);
  assert.equal(clock.utcTime, at.toISOString());
});

test("native macOS and Linux date agree with Core's local UTC offset", { skip: !["darwin", "linux"].includes(process.platform) }, () => {
  const nativeOffset = execFileSync("date", ["+%z"], { encoding: "utf8" }).trim();
  const coreOffset = hostLocalClock().localTime.slice(-6).replace(":", "");
  assert.equal(coreOffset, nativeOffset);
});

test("Core prompt and scheduling use host timezone at midnight and DST boundaries", () => {
  const code = `
    import { hostLocalClock } from './src/runtime/os-clock.ts';
    import { createProInstructionsV2 } from './src/runtime/instructions-v2.ts';
    import { resolveDueAt } from './src/followups/store.ts';
    const at = new Date('2026-12-03T18:00:00Z');
    const clock = hostLocalClock(at);
    const due = resolveDueAt({ at: '2026-12-04T05:00' }, +at);
    let skippedDST = false;
    try { resolveDueAt({ at: '2026-03-08T02:30' }, Date.parse('2026-03-08T00:00:00Z')); }
    catch { skippedDST = true; }
    console.log(JSON.stringify({ clock, due: new Date(due).toISOString(), skippedDST,
      dynamic: createProInstructionsV2({ today: clock.localTime.slice(0, 10) }).dynamic }));
  `;
  const run = TZ => JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], {
    cwd: new URL("../", import.meta.url), env: { ...process.env, TZ }, encoding: "utf8",
  }));
  const jakarta = run("Asia/Jakarta");
  assert.equal(jakarta.clock.localTime, "2026-12-04T01:00:00+07:00");
  assert.equal(jakarta.due, "2026-12-03T22:00:00.000Z");
  assert.match(jakarta.dynamic, /2026-12-04 \(Asia\/Jakarta\)/);
  const la = run("America/Los_Angeles");
  assert.equal(la.clock.localTime, "2026-12-03T10:00:00-08:00");
  assert.equal(la.skippedDST, true);
});
