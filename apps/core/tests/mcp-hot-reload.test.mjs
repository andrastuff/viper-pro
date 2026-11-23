import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { SkillLoader } from "../src/skills/loader.js";
import { registerSkillsRoutes } from "../src/skills/route.js";
import { touchConnectionRevision } from "../src/runtime/provisioning.js";
import { createOsMcpServerInstance } from "../src/server/os-mcp-server.js";
import { openSqliteDatabase } from "viper-engine";

async function createTempSkillsDir() {
  const tmp = path.join(os.tmpdir(), "viper-reload-skills-" + randomUUID());
  await fs.mkdir(path.join(tmp, "postgres-doctor"), { recursive: true });
  await fs.writeFile(
    path.join(tmp, "postgres-doctor", "SKILL.md"),
    `---\nname: postgres-doctor\ndescription: Test PG doctor\nparameters:\n  type: object\n---\n# SOP\nHealth check SOP`,
    "utf8"
  );
  return tmp;
}

test("MCP Hot-Reload: touchConnectionRevision increments revision in SQLite", async (t) => {
  const tmpDir = path.join(os.tmpdir(), "viper-mcp-db-" + randomUUID());
  await fs.mkdir(tmpDir, { recursive: true });
  const engineDbPath = path.join(tmpDir, "engine.db");

  t.after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  });

  const db = await openSqliteDatabase({ engine: engineDbPath });
  t.after(async () => {
    await db.end().catch(() => undefined);
  });

  // Setup minimal viper_engine schema for mcp_connections
  await db.migrate(`
    CREATE TABLE IF NOT EXISTS viper_engine.mcp_connections (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      app_id TEXT NOT NULL,
      tenant_key TEXT NOT NULL,
      server_id TEXT NOT NULL,
      auth_state TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      revoked_at_ms INTEGER,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
  `);

  const now = Date.now();
  await db.query(
    `INSERT INTO viper_engine.mcp_connections (id, actor_id, app_id, tenant_key, server_id, auth_state, revision, created_at_ms, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, 'ready', 1, ?, ?)`,
    ["conn_actor1", "actor_1", "pro", "", "srv_1", now, now]
  );
  await db.query(
    `INSERT INTO viper_engine.mcp_connections (id, actor_id, app_id, tenant_key, server_id, auth_state, revision, created_at_ms, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, 'ready', 1, ?, ?)`,
    ["conn_actor2", "actor_2", "pro", "", "srv_1", now, now]
  );

  await t.test("touch targeted actor increments only that actor's revision", async () => {
    const updated = await touchConnectionRevision(db, "actor_1", "pro", "");
    assert.equal(updated, 1);

    const rows1 = (await db.query("SELECT * FROM viper_engine.mcp_connections WHERE id = 'conn_actor1'")).rows;
    const rows2 = (await db.query("SELECT * FROM viper_engine.mcp_connections WHERE id = 'conn_actor2'")).rows;

    assert.equal(rows1[0].revision, 2);
    assert.equal(rows2[0].revision, 1);
  });

  await t.test("touch without actorId increments all connections", async () => {
    const updated = await touchConnectionRevision(db);
    assert.equal(updated, 2);

    const rows1 = (await db.query("SELECT * FROM viper_engine.mcp_connections WHERE id = 'conn_actor1'")).rows;
    const rows2 = (await db.query("SELECT * FROM viper_engine.mcp_connections WHERE id = 'conn_actor2'")).rows;

    assert.equal(rows1[0].revision, 3);
    assert.equal(rows2[0].revision, 2);
  });
});

test("MCP Hot-Reload: POST /api/v1/mcp/reload dynamically reloads skills without restarting", async (t) => {
  const dir = await createTempSkillsDir();
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });

  let onChangedFired = 0;
  const loader = new SkillLoader(dir);
  await loader.loadAll();
  assert.equal(loader.list().length, 1);

  const app = Fastify();
  registerSkillsRoutes(app, loader, async () => {
    onChangedFired++;
  });
  await app.ready();
  t.after(async () => {
    await app.close();
  });

  // Dynamically add a new skill to the directory directly (e.g. from an external tool or git pull)
  await fs.mkdir(path.join(dir, "network-inspector"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "network-inspector", "SKILL.md"),
    `---\nname: network-inspector\ndescription: Diagnoses DNS & connectivity\n---\n# Network SOP\nSteps`,
    "utf8"
  );

  // Before reload, loader does not have the new skill
  assert.equal(loader.list().length, 1);

  // Trigger reload endpoint
  const res = await app.inject({ method: "POST", url: "/api/v1/mcp/reload" });
  assert.equal(res.statusCode, 200);

  const payload = res.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.reloaded, true);
  assert.equal(payload.skillsCount, 2);
  assert.equal(onChangedFired, 1);

  // Verify the new skill is immediately available via GET /api/v1/skills
  const listRes = await app.inject({ method: "GET", url: "/api/v1/skills" });
  assert.equal(listRes.statusCode, 200);
  const listBody = listRes.json();
  assert.equal(listBody.skills.length, 2);
  assert.ok(listBody.skills.some((s) => s.name === "network-inspector"));
});

test("MCP Hot-Reload: os_mcp_reload tool triggers workspace and connection refresh", async (t) => {
  let onReloadMcpCalled = false;
  let workspaceRefreshCalled = false;

  const mockWorkspaces = {
    refreshAllSkills: async () => {
      workspaceRefreshCalled = true;
      return 3;
    },
  };

  const server = createOsMcpServerInstance({
    workspaces: mockWorkspaces,
    onReloadMcp: async () => {
      onReloadMcpCalled = true;
      return { reloaded: true, count: 5 };
    },
  });

  // Verify os_mcp_reload tool is registered
  const tools = server._tools || server._registeredTools;
  assert.ok(tools);
  assert.ok(tools.os_mcp_reload || tools.has?.("os_mcp_reload"));

  // Call the tool handler directly or through server
  const toolDef = tools.os_mcp_reload ?? tools.get?.("os_mcp_reload");
  assert.ok(toolDef);

  const result = await toolDef.handler({ reason: "test reload" });
  assert.equal(result.isError, false);
  const parsed = result.structuredContent;
  assert.equal(parsed.ok, true);
  assert.equal(parsed.reloaded, true);
  assert.equal(parsed.refreshedWorkspaces, 3);
  assert.deepEqual(parsed.details, { reloaded: true, count: 5 });
  assert.equal(workspaceRefreshCalled, true);
  assert.equal(onReloadMcpCalled, true);
});
