import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { migrateDatabase, openSqliteDatabase } from "viper-engine";
import { countActiveRuns } from "../../../scripts/lib/active-runs.mjs";
import { activeRunCounter } from "../src/server/active-runs.ts";

test("self_restart and the restart worker count the same active runs on the engine schema", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-active-runs-"));
  const pool = await openSqliteDatabase({ engine: path.join(root, "engine.db"), pro: path.join(root, "pro.db") });
  try {
    await migrateDatabase(pool);
    const now = Date.now(), live = now + 30_000;
    const add = async (id, status, lease) => {
      await pool.query(`INSERT INTO viper_engine.conversations(id,actor_id,app_id,tenant_key,created_at_ms,updated_at_ms)
        VALUES($1,$2,'viper-pro','[]',$3,$3)`, [`c-${id}`, `actor-${id}`, now]);
      await pool.query(`INSERT INTO viper_engine.runs(id,actor_id,app_id,tenant_key,conversation_id,status,revision,created_at_ms,updated_at_ms,lease_owner,lease_expires_at_ms)
        VALUES($1,$2,'viper-pro','[]',$3,$4,1,$5,$5,$6,$7)`, [id, `actor-${id}`, `c-${id}`, status, now, lease === null ? null : "worker", lease]);
    };
    await add("run-me", "running", live);
    await add("run-other-user", "running", live);
    await add("run-crashed", "running", now - 1000);
    await add("run-approval", "waiting_for_approval", null);
    await add("run-done", "completed", null);
    const count = activeRunCounter({ query: (sql, values) => pool.query(sql, values && [...values]), dialect: "sqlite" });
    assert.equal(await count("run-me"), 1);
    assert.equal(await count(undefined), 2);
    assert.equal(await countActiveRuns({ VIPER_DB_DRIVER: "sqlite", VIPER_DB_DIR: root }), 2, "the worker also waits for the run that asked");
    assert.equal(activeRunCounter(undefined), undefined);
  } finally {
    await pool.end();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
