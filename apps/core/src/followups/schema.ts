/**
 * Scheduled follow-ups table, as a REGULAR Pro migration. It must not be created ad hoc at runtime: the SQLite migrator verifies that
 * the schema objects in viper_pro match its migrations exactly, so an unmanaged table makes the next start refuse to migrate.
 */
export const SQLITE_FOLLOWUPS_DDL = `
CREATE TABLE viper_pro.followups (
  id TEXT PRIMARY KEY NOT NULL, actor_id TEXT NOT NULL, app_id TEXT NOT NULL, tenant_key TEXT NOT NULL,
  conversation_id TEXT NOT NULL, source_run_id TEXT, prompt TEXT NOT NULL, due_at TEXT NOT NULL,
  chain_depth INTEGER NOT NULL CHECK (chain_depth >= 1), provider TEXT, model TEXT, effort TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','started','cancelled','failed')),
  run_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, started_at TEXT, error TEXT
);
CREATE INDEX viper_pro.followups_due ON followups(status, due_at);
CREATE INDEX viper_pro.followups_owner ON followups(actor_id, app_id, tenant_key, status);
`;

export const POSTGRES_FOLLOWUPS_DDL = `
CREATE TABLE IF NOT EXISTS viper_pro.followups (
  id TEXT PRIMARY KEY NOT NULL, actor_id TEXT NOT NULL, app_id TEXT NOT NULL, tenant_key TEXT NOT NULL,
  conversation_id TEXT NOT NULL, source_run_id TEXT, prompt TEXT NOT NULL, due_at TEXT NOT NULL,
  chain_depth INTEGER NOT NULL CHECK (chain_depth >= 1), provider TEXT, model TEXT, effort TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','started','cancelled','failed')),
  run_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, started_at TEXT, error TEXT
);
CREATE INDEX IF NOT EXISTS followups_due ON viper_pro.followups(status, due_at);
CREATE INDEX IF NOT EXISTS followups_owner ON viper_pro.followups(actor_id, app_id, tenant_key, status);
INSERT INTO viper_pro.schema_version(version) VALUES(8) ON CONFLICT DO NOTHING;
`;
