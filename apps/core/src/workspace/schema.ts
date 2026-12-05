import { AUTH_DDL, AUTH_DDL_V3, AUTH_TABLES } from "../auth/schema.js";
import { MEMORY_DDL, MEMORY_TABLES } from "../memory/schema.js";
import { isSqlite } from "../runtime/database.js";
import type { ProPool } from "../runtime/database.js";
import { assertProSqlite, migrateProSqlite } from "./sqlite-schema.js";
import { MULTI_AGENT_TABLES, POSTGRES_MULTI_AGENT_DDL, POSTGRES_AGENT_PENDING_DDL, POSTGRES_AGENT_SCHEDULES_DDL } from "../multi-agent/schema.js";
import { POSTGRES_FOLLOWUPS_DDL } from "../followups/schema.js";
import { POSTGRES_SCHEDULE_DDL } from "../followups/schedule-schema.js";
import { POSTGRES_DREAMING_DDL } from "../dreaming/schema.js";
import { POSTGRES_DREAMING_SOURCES_DDL } from "../dreaming/evidence-schema.js";
import { POSTGRES_DREAMING_PROPOSALS_DDL } from "../dreaming/proposals-schema.js";
const DDL = `CREATE SCHEMA IF NOT EXISTS viper_pro;
CREATE TABLE IF NOT EXISTS viper_pro.schema_version(version integer PRIMARY KEY);
CREATE TABLE IF NOT EXISTS viper_pro.workspaces(
 id uuid PRIMARY KEY, actor_id text NOT NULL, app_id text NOT NULL, tenant_key text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('private','shared','evolution')), label text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS workspace_private_owner ON viper_pro.workspaces(actor_id,app_id,tenant_key) WHERE kind='private';
CREATE TABLE IF NOT EXISTS viper_pro.workspace_members(
 workspace_id uuid NOT NULL REFERENCES viper_pro.workspaces(id), actor_id text NOT NULL,
 role text NOT NULL CHECK(role IN ('viewer','editor')), PRIMARY KEY(workspace_id,actor_id));
CREATE TABLE IF NOT EXISTS viper_pro.progress(
 workspace_id uuid NOT NULL REFERENCES viper_pro.workspaces(id), project_id text NOT NULL, task_id text NOT NULL,
 revision integer NOT NULL, body jsonb NOT NULL, updated_by text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,task_id));
CREATE TABLE IF NOT EXISTS viper_pro.progress_changes(
 workspace_id uuid NOT NULL, project_id text NOT NULL, task_id text NOT NULL, revision integer NOT NULL,
 body jsonb NOT NULL, updated_by text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,project_id,task_id,revision));
CREATE TABLE IF NOT EXISTS viper_pro.evolution(
 id uuid PRIMARY KEY, workspace_id uuid UNIQUE REFERENCES viper_pro.workspaces(id), actor_id text NOT NULL,
 app_id text NOT NULL, tenant_key text NOT NULL, revision integer NOT NULL, status text NOT NULL,
 body jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS viper_pro.evolution_changes(
 id uuid NOT NULL REFERENCES viper_pro.evolution(id), revision integer NOT NULL, status text NOT NULL,
 body jsonb NOT NULL, actor_id text NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(id,revision));
INSERT INTO viper_pro.schema_version(version) VALUES(1) ON CONFLICT DO NOTHING;`;
export async function migrateProDatabase(pool: ProPool) {
  if (isSqlite(pool)) return migrateProSqlite(pool);
  const tx = await pool.connect();
  try {
    await tx.query("BEGIN"); await tx.query("SELECT pg_advisory_xact_lock(731854298)"); await tx.query(DDL); await tx.query(AUTH_DDL); await tx.query(AUTH_DDL_V3); await tx.query(MEMORY_DDL);
    await tx.query(POSTGRES_MULTI_AGENT_DDL); await tx.query(POSTGRES_AGENT_PENDING_DDL); await tx.query(POSTGRES_AGENT_SCHEDULES_DDL); await tx.query(POSTGRES_FOLLOWUPS_DDL);
    await tx.query(POSTGRES_DREAMING_DDL); await tx.query(POSTGRES_DREAMING_SOURCES_DDL);
    await tx.query(POSTGRES_DREAMING_PROPOSALS_DDL); await tx.query(POSTGRES_SCHEDULE_DDL); await tx.query("COMMIT");
  } catch (error) { await tx.query("ROLLBACK"); throw error; } finally { tx.release(); }
}
export async function assertProSchema(pool: ProPool) {
  if (isSqlite(pool)) return assertProSqlite(pool);
  try {
    const result = await pool.query("SELECT version FROM viper_pro.schema_version WHERE version BETWEEN 1 AND 13");
    if (result.rowCount !== 13) throw new Error("Missing Pro schema");
    const tables = await pool.query("SELECT bool_and(to_regclass('viper_pro.' || name) IS NOT NULL) AS ready FROM unnest($1::text[]) AS name", [["workspaces", "workspace_members", "progress", "progress_changes", "evolution", "evolution_changes", ...AUTH_TABLES, ...MEMORY_TABLES, ...MULTI_AGENT_TABLES, "agent_pending", "followups", "dreaming_settings", "dreaming_runs", "dreaming_sources", "dreaming_proposals", "schedules", "schedule_runs", "schedule_controls"]]);
    if (tables.rows[0].ready !== true) throw new Error("Incomplete Pro schema");
  } catch { throw new Error("Pro workspace database is not migrated; run npm run db:migrate"); }
}
