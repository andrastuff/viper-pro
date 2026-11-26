import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { buildAwareness } from "../src/server/build-awareness.ts";

async function file(target, at) {
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, "x");
  const time = new Date(at); await utimes(target, time, time);
}

test("build awareness flags orphan dist modules and src newer than the running build", async () => {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const core = await mkdtemp(path.join(base, "build-aware-"));
  try {
    const entry = path.join(core, "dist", "main.js");
    assert.deepEqual(await buildAwareness(core, entry), { running: "dist", dist: "absent" });

    await file(path.join(core, "src", "main.ts"), "2026-11-24T01:00:00Z");
    await file(path.join(core, "src", "memory", "store.ts"), "2026-11-24T01:00:00Z");
    await file(path.join(core, "src", "types.d.ts"), "2026-11-24T01:00:00Z");
    await file(path.join(core, "dist", "main.js"), "2026-11-24T02:00:00Z");
    await file(path.join(core, "dist", "memory", "store.js"), "2026-11-24T02:00:00Z");
    const clean = await buildAwareness(core, entry);
    assert.equal(clean.stale, false); assert.deepEqual(clean.orphanModules, []); assert.equal(clean.warnings, undefined);

    await file(path.join(core, "dist", "memory", "legacy.js"), "2026-11-24T02:00:00Z"); // built from another tree
    await file(path.join(core, "src", "memory", "store.ts"), "2026-11-24T03:00:00Z");   // edited after the build
    const report = await buildAwareness(core, entry);
    assert.deepEqual(report.orphanModules, ["memory/legacy"]);
    assert.equal(report.stale, true);
    assert.equal(report.warnings.length, 2);
    assert.equal((await buildAwareness(core, path.join(core, "src", "main.ts"))).running, "src");
    assert.equal((await buildAwareness(core, path.join(core, "src", "main.ts"))).warnings.length, 1, "stale is irrelevant when running from src");
  } finally { await rm(core, { recursive: true, force: true }); }
});
