import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import pg from "pg";
import { createDatabasePool, migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { importLegacyMemories } from "../src/memory/legacy-import.ts";
import { ProjectMemoryStore } from "../src/memory/store.ts";
import { upgradeSchema } from "../src/runtime/schema-upgrade.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";

// Shape of the unreleased build's table, as found on a real install (2026-11-24).
const LEGACY_DDL = `CREATE TABLE viper_pro.project_memories (id text PRIMARY KEY, workspace_id text NOT NULL, category text NOT NULL,
  title text NOT NULL, content text NOT NULL, tags jsonb NOT NULL DEFAULT '[]', project_id text NOT NULL,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL)`;
const scope = actor => scopeFromAuthenticatedIdentity({ appId: parseId("app", "viper-pro"), actorId: parseId("actor", actor) });

test("legacy unscoped notes move into the right private workspaces, once, without leaking", { timeout: 60000, skip: !process.env.VIPER_DB_HOST && "needs VIPER_DB_* in .env" }, async () => {
  const name = `viper_legacy_test_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const settings = { host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT || 5432), user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD };
  const admin = new pg.Client({ ...settings, database: "postgres" }); await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  const pool = createDatabasePool({ ...settings, database: name, ssl: false, maxConnections: 4 });
  try {
    await migrateDatabase(pool); await migrateProDatabase(pool);
    assert.deepEqual(await importLegacyMemories(pool, "viper-pro"), { found: false, imported: 0, skipped: [] }, "fresh installs: nothing to do");

    const now = new Date().toISOString();
    await pool.query(`INSERT INTO viper_pro.accounts(id,username,display_name,password_hash,role,actor_id,created_at)
      VALUES ($1,'owner1','Owner','x','owner','owner-actor',$2), ($3,'member1','Member','x','user','member-actor',$2)`, [randomUUID(), now, randomUUID()]);
    await pool.query(LEGACY_DDL);
    const rows = [
      ["mem-seed", "system", "learning", "PowerShell quoting", "Use single quotes for $ literals.", ["powershell"], "viper-pro"],
      ["mem-owner", "owner-actor", "decision", "Auto migrate at start", "Core migrates itself.", ["database"], "viper-pro"],
      ["mem-member", "member-actor", "architecture", "Member private note", "Only the member may see this.", [], "Side Project"],
      ["mem-bad", "member-actor", "learning", "Leaky", "api_key = abcdefghijklmnopqrst", [], "viper-pro"],
      ["mem-unknown", "unknown-actor", "learning", "Unknown owner", "Keep in archive.", [], "viper-pro"],
    ];
    for (const [id, ws, category, title, content, tags, projectId] of rows)
      await pool.query("INSERT INTO viper_pro.project_memories VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)", [id, ws, category, title, content, JSON.stringify(tags), projectId, now]);

    const report = await upgradeSchema(pool, true); // the normal start path runs the import
    assert.equal(report.legacyMemories, 2);

    const workspaces = new WorkspaceStore(pool);
    const owner = new ProjectMemoryStore(pool, (await workspaces.personal(scope("owner-actor"))).id);
    const member = new ProjectMemoryStore(pool, (await workspaces.personal(scope("member-actor"))).id);
    const mine = await owner.search("", { limit: 20 });
    assert.deepEqual(mine.items.map(item => item.title), ["Auto migrate at start"]);
    const theirs = await member.search("", { limit: 20 });
    assert.deepEqual(theirs.items.map(item => [item.title, item.project, item.kind]), [["Member private note", "side-project", "fact"]]);
    assert.equal((await owner.search("member private")).items.length, 0, "owner does not see the member's note");
    assert.equal((await member.search("powershell")).items.length, 0, "member does not see the owner's notes");

    const tables = await pool.query("SELECT to_regclass('viper_pro.project_memories') AS old, to_regclass('viper_pro.project_memories_legacy') AS kept");
    assert.equal(tables.rows[0].old, null, "legacy tools can no longer read the unscoped table");
    assert.notEqual(tables.rows[0].kept, null, "data is kept for audit, not dropped");
    assert.equal((await pool.query("SELECT count(*) AS n FROM viper_pro.project_memories_legacy")).rows[0].n, "5");
    assert.deepEqual(await importLegacyMemories(pool, "viper-pro"), { found: false, imported: 0, skipped: [] }, "runs only once");
  } finally {
    await pool.end();
    // No WITH (FORCE): it would kill pool connections that are still closing. A plain DROP waits for them.
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`); await admin.end();
  }
});
