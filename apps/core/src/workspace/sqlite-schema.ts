import { createHash } from "node:crypto";
import { MULTI_AGENT_DDL, SQLITE_AGENT_PENDING_DDL, SQLITE_AGENT_SCHEDULES_DDL } from "../multi-agent/schema.js";
import { SQLITE_FOLLOWUPS_DDL } from "../followups/schema.js";
import { SQLITE_SCHEDULE_DDL, SQLITE_SCHEDULE_DELIVERY_DDL } from "../followups/schedule-schema.js";
import { SQLITE_DREAMING_DDL } from "../dreaming/schema.js";
import { SQLITE_DREAMING_SOURCES_DDL } from "../dreaming/evidence-schema.js";
import { SQLITE_DREAMING_PROPOSALS_DDL } from "../dreaming/proposals-schema.js";
import type { SqlitePool } from "viper-engine";
import { SQLITE_AUTH_SCHEMA } from "../auth/sqlite-schema.js";
import { SQLITE_MEMORY_SCHEMA } from "../memory/schema.js";

const SCHEMA = `
CREATE TABLE viper_pro.workspaces (
  id TEXT PRIMARY KEY NOT NULL, actor_id TEXT NOT NULL, app_id TEXT NOT NULL, tenant_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('private','shared','evolution')), label TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE UNIQUE INDEX viper_pro.workspace_private_owner ON workspaces(actor_id,app_id,tenant_key) WHERE kind='private';
CREATE TABLE viper_pro.workspace_members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('viewer','editor')), PRIMARY KEY(workspace_id,actor_id)
) STRICT;
CREATE TABLE viper_pro.progress (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id), project_id TEXT NOT NULL, task_id TEXT NOT NULL,
  revision INTEGER NOT NULL, body TEXT NOT NULL CHECK(json_valid(body) AND json_type(body) = 'object'),
  updated_by TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(workspace_id,project_id,task_id)
) STRICT;
CREATE TABLE viper_pro.progress_changes (
  workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, task_id TEXT NOT NULL, revision INTEGER NOT NULL,
  body TEXT NOT NULL CHECK(json_valid(body) AND json_type(body) = 'object'), updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(workspace_id,project_id,task_id,revision)
) STRICT;
CREATE TABLE viper_pro.evolution (
  id TEXT PRIMARY KEY NOT NULL, workspace_id TEXT UNIQUE REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  app_id TEXT NOT NULL, tenant_key TEXT NOT NULL, revision INTEGER NOT NULL, status TEXT NOT NULL,
  body TEXT NOT NULL CHECK(json_valid(body) AND json_type(body) = 'object'),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE TABLE viper_pro.evolution_changes (
  id TEXT NOT NULL REFERENCES evolution(id), revision INTEGER NOT NULL, status TEXT NOT NULL,
  body TEXT NOT NULL CHECK(json_valid(body) AND json_type(body) = 'object'), actor_id TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), PRIMARY KEY(id,revision)
) STRICT;
`;

const NAMES = ["workspaces", "accounts", "project-memory", "persistent-agents", "agent-pending", "agent-schedules", "followups", "dreaming", "dreaming-sources", "dreaming-proposals", "schedules", "schedule-delivery"];
/** Ordered Pro SQLite migrations; exported so tests can recreate a database from an earlier release. */
export const MIGRATIONS = [SCHEMA, SQLITE_AUTH_SCHEMA, SQLITE_MEMORY_SCHEMA, MULTI_AGENT_DDL, SQLITE_AGENT_PENDING_DDL, SQLITE_AGENT_SCHEDULES_DDL, SQLITE_FOLLOWUPS_DDL, SQLITE_DREAMING_DDL, SQLITE_DREAMING_SOURCES_DDL, SQLITE_DREAMING_PROPOSALS_DDL, SQLITE_SCHEDULE_DDL, SQLITE_SCHEDULE_DELIVERY_DDL].map((source, index) => {
  const sql = source.replace(/\r\n/g, "\n");
  return { version: index + 1, name: NAMES[index] ?? `migration-${index + 1}`, sql,
    checksum: createHash("sha256").update(sql).digest("hex") };
});

export async function migrateProSqlite(pool: SqlitePool) {
  await pool.migrateSeries(MIGRATIONS, "viper_pro");
}

export async function assertProSqlite(pool: SqlitePool) {
  if (await pool.migrationVersion(MIGRATIONS, "viper_pro") !== MIGRATIONS.length) {
    throw new Error("Pro SQLite database is not migrated; run npm run db:migrate");
  }
}
