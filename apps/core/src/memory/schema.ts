/**
 * Project memory (schema version 4 of viper_pro): durable, searchable facts, decisions, lessons and pitfalls per
 * workspace and project, so later sessions recall them instead of starting from zero. Scoped by workspace, never global.
 */
export const MEMORY_TABLES = ["project_memory"] as const;
export const MEMORY_KINDS = ["fact", "decision", "lesson", "pitfall"] as const;
export const MEMORY_READ_TOOLS = ["project_memory_search", "project_memory_read", "workspace_briefing"] as const;

export const MEMORY_DDL = `
CREATE TABLE IF NOT EXISTS viper_pro.project_memory(
 id uuid PRIMARY KEY,
 workspace_id uuid NOT NULL REFERENCES viper_pro.workspaces(id),
 project_id text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('fact','decision','lesson','pitfall')),
 title text NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
 title_key text NOT NULL,
 body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
 tags jsonb NOT NULL DEFAULT '[]',
 created_by text NOT NULL,
 updated_by text NOT NULL,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 expires_at timestamptz,
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS project_memory_title ON viper_pro.project_memory(workspace_id, project_id, title_key);
CREATE INDEX IF NOT EXISTS project_memory_recent ON viper_pro.project_memory(workspace_id, updated_at DESC);
INSERT INTO viper_pro.schema_version(version) VALUES(4) ON CONFLICT DO NOTHING;`;

export const SQLITE_MEMORY_SCHEMA = `
CREATE TABLE viper_pro.project_memory (
  id TEXT PRIMARY KEY NOT NULL, workspace_id TEXT NOT NULL REFERENCES workspaces(id), project_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('fact','decision','lesson','pitfall')),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 160), title_key TEXT NOT NULL,
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
  tags TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(tags) AND json_type(tags) = 'array'),
  created_by TEXT NOT NULL, updated_by TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX viper_pro.project_memory_title ON project_memory(workspace_id,project_id,title_key);
CREATE INDEX viper_pro.project_memory_recent ON project_memory(workspace_id,updated_at);
`;
