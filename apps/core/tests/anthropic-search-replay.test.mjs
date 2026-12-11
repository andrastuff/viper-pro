import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openSqliteDatabase } from "viper-engine";
import { SecretBox } from "../src/auth/crypto.ts";
import { SQLITE_AUTH_SCHEMA } from "../src/auth/sqlite-schema.ts";
import { AnthropicSearchReplayStore } from "../src/models/anthropic-search-replay.ts";

test("Anthropic Tool Search replay persists with encryption, expires, and rejects a swapped row", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-search-replay-test-"));
  const files = { engine: path.join(root, "engine.db"), pro: path.join(root, "pro.db") };
  const boundKey = "a".repeat(64), foreignKey = "b".repeat(64);
  const blocks = [{ type: "tool_search_tool_result", tool_use_id: "fixture-search" }];
  const box = new SecretBox(Buffer.alloc(32, 65));
  let now = Date.UTC(2026, 11, 11);
  let pool = await openSqliteDatabase(files);
  try {
    await pool.query(SQLITE_AUTH_SCHEMA.slice(SQLITE_AUTH_SCHEMA.indexOf("CREATE TABLE viper_pro.settings")).trim());
    const store = new AnthropicSearchReplayStore(pool, box, () => now);
    await store.save(boundKey, blocks);
    await pool.end();
    pool = await openSqliteDatabase(files);
    const reopened = new AnthropicSearchReplayStore(pool, box, () => now);
    assert.deepEqual((await reopened.loadMany([boundKey])).get(boundKey), blocks);
    const { rows } = await pool.query("SELECT key, value FROM viper_pro.settings");
    assert.equal(rows.length, 1);
    assert.ok(!rows[0].value.includes("fixture-search"));
    await pool.query("INSERT INTO viper_pro.settings(key,value,updated_at) VALUES ($1,$2,$3)",
      [rows[0].key.slice(0, -64) + foreignKey, rows[0].value, new Date(now).toISOString()]);
    assert.equal((await reopened.loadMany([foreignKey])).size, 0);
    now += 73 * 60 * 60 * 1_000;
    assert.equal((await reopened.loadMany([boundKey])).size, 0);
  } finally {
    await pool.end();
    await fs.rm(root, { recursive: true, force: true });
  }
});
