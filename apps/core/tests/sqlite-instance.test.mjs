import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { openSqliteDatabase } from "viper-engine";
import { acquireSqliteInstance } from "../src/runtime/sqlite-instance.ts";

test("SQLite crash releases the instance lock, preserves commits and rolls back unfinished work", async () => {
  const base = path.resolve("artifacts");
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(path.join(base, "sqlite-lock-"));
  const file = path.join(dir, "lock.sqlite");
  const engine = path.join(dir, "engine.db");
  const moduleUrl = new URL("../src/runtime/sqlite-instance.ts", import.meta.url);
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import { acquireSqliteInstance } from ${JSON.stringify(moduleUrl.href)};
    import { openSqliteDatabase } from "viper-engine";
    await acquireSqliteInstance(process.argv[1], { waitMs: 0 });
    const db = await openSqliteDatabase({ engine: process.argv[2] });
    await db.migrate('CREATE TABLE viper_engine.crash_fixture (id INTEGER PRIMARY KEY)');
    await db.query('INSERT INTO viper_engine.crash_fixture VALUES (1)');
    const tx = await db.connect();
    await tx.query('BEGIN IMMEDIATE');
    await tx.query('INSERT INTO viper_engine.crash_fixture VALUES (2)');
    console.log("locked");
    setInterval(() => {}, 1000);
  `, file, engine], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const exited = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  try {
    const ready = await Promise.race([once(lines, "line"), exited]);
    assert.equal(ready[0], "locked");
    await assert.rejects(acquireSqliteInstance(file, { waitMs: 0 }), { name: "SingleInstanceError" });
    child.kill();
    await exited;
    const next = await acquireSqliteInstance(file, { waitMs: 1000 });
    await next.release();
    const final = await acquireSqliteInstance(file, { waitMs: 0 });
    await final.release();
    const recovered = await openSqliteDatabase({ engine });
    try {
      const result = await recovered.query("SELECT id FROM viper_engine.crash_fixture ORDER BY id");
      assert.deepEqual(result.rows.map(row => row.id), [1]);
    } finally { await recovered.end(); }
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    assert.equal(path.dirname(path.resolve(dir)), base);
    await rm(dir, { recursive: true, force: true });
  }
});
