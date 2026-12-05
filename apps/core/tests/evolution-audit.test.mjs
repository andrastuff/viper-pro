import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import pg from "pg";
import { createDatabasePool, migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { openProDatabase } from "../src/runtime/database.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";
import { EvolutionStore } from "../src/evolution/store.ts";
import { EvolutionService } from "../src/evolution/service.ts";
import { gitCommand } from "../src/tools/os/git.ts";

async function check(db) {
  await migrateDatabase(db); await migrateProDatabase(db);
  const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "audit-owner"), appId: parseId("app", "viper-pro") });
  const other = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "other"), appId: scope.appId });
  const store = new EvolutionStore(db, new WorkspaceStore(db));
  await store.create(scope, "ordinary", ["verify"]);
  const record = await store.create(scope, "investigate", ["reproduce"], { type: "dreaming_audit", fingerprint: "a".repeat(64), reproduced: false });
  assert.equal((await store.openAuditProposals(scope)).length, 1);
  assert.equal((await store.openAuditProposals(other)).length, 0);
  await store.save(scope, record, "rejected", record.body);
  assert.equal((await store.openAuditProposals(scope)).length, 0);
}

test("audit proposal persistence is scoped on SQLite", async () => {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const dir = await mkdtemp(path.join(base, "evolution-audit-"));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(dir, "db") });
  try { await check(db); } finally { await db.end(); await rm(dir, { recursive: true, force: true }); }
});

test("an audit proposal cannot prepare a worktree without a paired evaluator", async () => {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "evolution-guard-"));
  try {
    await gitCommand(root, ["init"]);
    const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "audit-owner"), appId: parseId("app", "viper-pro") });
    const record = { id: "proposal", revision: 1, status: "proposed", body: { provenance: { type: "dreaming_audit" } } };
    const service = new EvolutionService(root, { operator: () => true }, { get: async () => record }, async () => ({}));
    await assert.rejects(service.prepare(scope, record.id, 1), /paired baseline evaluator/);
    const list = await gitCommand(root, ["worktree", "list", "--porcelain"]);
    assert.equal((list.stdout.match(/^worktree /gm) ?? []).length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("audit proposal persistence is scoped on PostgreSQL", { skip: !process.env.VIPER_DB_HOST }, async () => {
  const name = `viper_evo_audit_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const options = { host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT || 5432),
    user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD };
  const admin = new pg.Client({ ...options, database: "postgres" }); await admin.connect();
  let db;
  try { await admin.query(`CREATE DATABASE "${name}"`); db = createDatabasePool({ ...options, database: name, ssl: false, maxConnections: 4 }); await check(db); }
  finally { await db?.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}"`); await admin.end(); }
});
