import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { ProjectMemoryStore } from "../src/memory/store.ts";
import { rank, stem, tokens } from "../src/memory/search.ts";
import { MEMORY_READ_TOOLS } from "../src/memory/schema.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { assertProSchema, migrateProDatabase } from "../src/workspace/schema.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";
import { shellHint } from "../src/tools/os/shell-hints.ts";
import { decideProTool } from "../src/runtime/tool-policy.ts";
import { CORE_PINNED_TOOLS } from "../src/config/core-tools.ts";
import { registerProjectMemoryRoutes } from "../src/memory/routes.ts";

const scopeFor = actor => scopeFromAuthenticatedIdentity({ appId: parseId("app", "viper-pro"), actorId: parseId("actor", actor) });

test("search: light stemming and prefix matching rank title and tags above body", () => {
  assert.equal(stem("kuotanya"), "kuota");
  assert.ok(tokens("PowerShell quoting $p").includes("$p"));
  const items = [
    { id: "a", project: "viper-pro", kind: "pitfall", title: "Nested powershell -Command eats $variables", body: "Use -File instead.", tags: ["shell"], updatedAt: "2026-11-01T00:00:00Z" },
    { id: "b", project: "viper-pro", kind: "fact", title: "Database driver", body: "Core uses postgres; powershell is the default shell.", tags: [], updatedAt: "2026-11-02T00:00:00Z" },
    { id: "c", project: "other", kind: "lesson", title: "Unrelated", body: "Nothing here.", tags: [], updatedAt: "2026-11-03T00:00:00Z" },
  ];
  const hits = rank(items, "powershell variable quoting", 5);
  assert.deepEqual(hits.map(hit => hit.id), ["a", "b"]);
  assert.ok(hits[0].score > hits[1].score);
  assert.equal(rank(items, "", 2)[0].id, "c", "empty query lists the most recent notes");

  const bm25Items = [
    { id: "common-long", project: "p", kind: "fact", title: "Server guide", body: "server ".repeat(40) + "setup notes", tags: [], updatedAt: "2026-11-01T00:00:00Z" },
    { id: "rare-match", project: "p", kind: "fact", title: "Migration", body: "server runs pgvector index", tags: [], updatedAt: "2026-11-02T00:00:00Z" },
  ];
  const bm25Hits = rank(bm25Items, "server pgvector", 5);
  assert.equal(bm25Hits[0].id, "rare-match", "BM25 IDF prioritizes rare term pgvector over repeated common term server");

  const hybridItems = [
    { id: "auth-note", project: "p", kind: "fact", title: "Bearer JWT session expired", body: "Refresh token flow failed with 401.", tags: ["security"], updatedAt: "2026-11-01T00:00:00Z" },
    { id: "unrelated", project: "p", kind: "fact", title: "CSS layout", body: "Flexbox margin spacing.", tags: [], updatedAt: "2026-11-02T00:00:00Z" },
  ];
  const crossLingual = rank(hybridItems, "masalah otentikasi", 5);
  assert.deepEqual(crossLingual.map(h => h.id), ["auth-note"], "cross-lingual semantic concept matches otentikasi -> Bearer JWT session");
});

test("project memory persists per workspace on SQLite: upsert, search, read, forget, isolation, secrets", { timeout: 60000 }, async () => {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "pro-memory-"));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try {
    await migrateDatabase(db); await migrateProDatabase(db); await migrateProDatabase(db); await assertProSchema(db);
    const owner = scopeFor("owner-actor"), other = scopeFor("other-actor");
    const workspaces = new WorkspaceStore(db);
    const mine = new ProjectMemoryStore(db, (await workspaces.personal(owner)).id);
    const theirs = new ProjectMemoryStore(db, (await workspaces.personal(other)).id);

    const first = await mine.save(owner, { project: "viper-pro", kind: "pitfall", title: "Nested powershell -Command", body: "Outer shell expands $p.", tags: ["Shell", "shell"] });
    assert.equal(first.updated, false);
    const again = await mine.save(owner, { project: "viper-pro", kind: "lesson", title: "nested  PowerShell -command", body: "Write a .ps1 and use -File.", tags: ["shell"], expectedRevision: 1 });
    assert.equal(again.id, first.id, "same project + normalized title refines the note");
    assert.equal(again.updated, true);
    assert.equal(again.revision, 2);
    await mine.save(owner, { project: "viper-pro", kind: "decision", title: "Memory lives in viper_pro", body: "Scoped by workspace.", tags: [] });

    const found = await mine.search("powershell file", { project: "viper-pro" });
    assert.equal(found.total, 2);
    assert.equal(found.items[0].id, first.id);
    assert.equal(found.items[0].revision, 2);
    assert.equal(found.items[0].updatedBy, owner.actorId);
    assert.equal(found.items[0].expiresAt, null);
    const note = await mine.read(first.id);
    assert.equal(note.kind, "lesson"); assert.deepEqual(note.tags, ["shell"]); assert.match(note.body, /-File/);
    assert.equal(note.createdBy, owner.actorId);
    assert.equal(note.updatedBy, owner.actorId);
    await assert.rejects(mine.save(owner, { project: "viper-pro", kind: note.kind, title: note.title, body: "Stale edit", expectedRevision: 1 }), /revision conflict/);
    assert.equal((await mine.search("", { kind: "decision" })).items.length, 1);

    assert.equal((await theirs.search("powershell")).total, 0, "other users never see this workspace's notes");
    await assert.rejects(theirs.read(first.id), /not found/);
    await assert.rejects(theirs.forget(first.id, 2), /not found/);
    await assert.rejects(mine.save(owner, { project: "viper-pro", kind: "fact", title: "Leaky", body: "api_key = abcdefghijklmnop" }), /secrets/);
    await assert.rejects(mine.save(owner, { project: "Bad Project", kind: "fact", title: "Bad", body: "x" }));

    assert.deepEqual(await mine.forget(first.id, 2), { id: first.id, forgotten: true });
    assert.equal((await mine.search("powershell")).total, 1);
    const expiring = await mine.save(owner, { project: "viper-pro", kind: "fact", title: "Short-lived token policy", body: "Temporary scope.",
      expiresAt: "2099-01-01T00:00:00.000Z", expectedRevision: 0 });
    assert.equal((await mine.read(expiring.id)).expiresAt, "2099-01-01T00:00:00.000Z");
    await db.query("UPDATE viper_pro.project_memory SET expires_at=$1 WHERE id=$2", ["2000-01-01T00:00:00.000Z", expiring.id]);
    await assert.rejects(mine.read(expiring.id), /not found/);
    assert.ok(!(await mine.search("short-lived")).items.some(item => item.id === expiring.id));

    const app = Fastify();
    registerProjectMemoryRoutes(app, { store: workspaces, authenticate: async token => ({
      vps_owner: owner, vpt_owner: owner, vps_other: other,
    })[token] });
    try {
      const path = "/api/pro/project-memory";
      const as = token => ({ authorization: `Bearer ${token}` });
      const list = (await app.inject({ url: path, headers: as("vps_owner") })).json();
      assert.equal(list.items.length, 1);
      const url = `${path}/${list.items[0].id}`, payload = { body: "User corrected this.", revision: 1, expiresAt: null };
      assert.equal((await app.inject({ url, headers: as("vps_other") })).statusCode, 404);
      assert.equal((await app.inject({ method: "PUT", url, headers: as("vpt_owner"), payload })).statusCode, 403);
      const saved = await app.inject({ method: "PUT", url, headers: as("vps_owner"), payload });
      assert.equal(saved.statusCode, 200, saved.body);
      assert.equal(saved.json().revision, 2);
      assert.equal((await app.inject({ method: "PUT", url, headers: as("vps_owner"), payload })).statusCode, 409);
      assert.equal((await app.inject({ method: "DELETE", url: `${url}?revision=2`, headers: as("vps_owner") })).statusCode, 204);
    } finally { await app.close(); }

    const { recordRecoveredPitfall } = await import("../src/runtime/proactive-context.ts");
    assert.equal(await recordRecoveredPitfall(mine, owner, "os__os_shell_exec", "Unexpected && token", "Use ;"), true);
    assert.equal(await recordRecoveredPitfall(mine, owner, "os__os_shell_exec", "Unexpected && token", "Use ;"), true, "updating same pitfall supplies expectedRevision");
    assert.equal(await recordRecoveredPitfall(mine, owner, "os__os_shell_exec", "Cannot bind parameter", "Fix syntax"), true, "distinct error on same tool creates separate pitfall");
    const renewed = await mine.save(owner, { project: "viper-pro", kind: "fact", title: "Short-lived token policy", body: "Renewed after expiration.", tags: [] });
    assert.equal(renewed.revision, 2, "expired row can be cleanly re-saved without revision conflict");
  } finally { await db.end(); await rm(root, { recursive: true, force: true }); }
});

test("memory tools: read-only recall, direct and shared writes always reviewed", () => {
  const config = { safeMode: true, requireDocker: false, workspacePython: { installPolicy: "approval" } };
  const readOnly = new Set(MEMORY_READ_TOOLS);
  assert.equal(decideProTool(config, readOnly, "project_memory_search"), "execute");
  assert.equal(decideProTool(config, readOnly, "project_memory_save"), "requires_approval");
  assert.equal(decideProTool(config, readOnly, "project_memory_forget"), "requires_approval");
  assert.equal(decideProTool({ ...config, safeMode: false }, readOnly, "workspace_tool", "project_memory_forget"), "requires_approval");
  assert.ok(CORE_PINNED_TOOLS.includes("project_memory_search") && CORE_PINNED_TOOLS.includes("workspace_briefing"));
});

test("shell hint explains nested powershell -Command quoting", () => {
  const command = "powershell -NoProfile -Command \"$p=Get-Process; $p | Select-Object -First 1\"";
  assert.match(shellHint("win32", 1, "An empty pipe element is not allowed. ParserError", command), /nested powershell/);
  assert.equal(shellHint("win32", 1, "An empty pipe element is not allowed.", "Get-Process | Select-Object -First 1"), undefined);
  assert.equal(shellHint("win32", 0, "ParserError", command), undefined);
  assert.match(shellHint("win32", 1, "grep : The term 'grep' is not recognized as the name of a cmdlet"), /os_grep/);
});
