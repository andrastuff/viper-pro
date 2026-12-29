import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { BUILD_RECORD, coreInputsHash } from "../scripts/build-inputs.mjs";
import { buildAwareness } from "../src/server/build-awareness.ts";

async function file(target, at) {
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, "x");
  const time = new Date(at); await utimes(target, time, time);
}

test("a build record decides by content: newer file times are not stale, a changed source with old times is", async () => {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const core = await mkdtemp(path.join(base, "build-aware-"));
  try {
    const entry = path.join(core, "dist", "main.js"), source = path.join(core, "src", "main.ts");
    await file(source, "2026-12-29T12:30:00Z"); // copied to the server after the build
    await file(entry, "2026-12-29T12:09:00Z");
    await mkdir(path.join(core, "scripts"));
    await copyFile(path.resolve("scripts/build-inputs.mjs"), path.join(core, "scripts", "build-inputs.mjs"));
    assert.equal((await buildAwareness(core, entry)).stale, true, "without a record the file times decide");

    await writeFile(path.join(core, "dist", BUILD_RECORD), JSON.stringify({ core: coreInputsHash(core) }));
    const copied = await buildAwareness(core, entry);
    assert.equal(copied.stale, false); assert.equal(copied.warnings, undefined);

    await writeFile(source, "changed");
    const old = new Date("2026-01-01T00:00:00Z"); await utimes(source, old, old);
    const changed = await buildAwareness(core, entry);
    assert.equal(changed.stale, true); assert.equal(changed.warnings.length, 1);
  } finally { await rm(core, { recursive: true, force: true }); }
});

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
