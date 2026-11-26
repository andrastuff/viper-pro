export const MULTI_AGENT_TABLES = ["persistent_agents", "agent_inbox"] as const;

// Shared by SQLite and PostgreSQL. Timestamps use UTC ISO 8601 strings.
export const MULTI_AGENT_DDL = `
CREATE TABLE IF NOT EXISTS viper_pro.persistent_agents (
  id TEXT PRIMARY KEY NOT NULL, actor_id TEXT NOT NULL, app_id TEXT NOT NULL, tenant_key TEXT NOT NULL,
  conversation_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, instructions TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0), created_at TEXT NOT NULL,
  UNIQUE (id, actor_id, app_id, tenant_key)
);
CREATE TABLE IF NOT EXISTS viper_pro.agent_inbox (
  id TEXT PRIMARY KEY NOT NULL, agent_id TEXT NOT NULL, actor_id TEXT NOT NULL, app_id TEXT NOT NULL, tenant_key TEXT NOT NULL,
  request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, prompt TEXT NOT NULL, due_at TEXT NOT NULL,
  model TEXT NOT NULL, provider TEXT NOT NULL, instructions TEXT NOT NULL, source_id TEXT, run_id TEXT NOT NULL UNIQUE,
  cancelled_at TEXT, created_at TEXT NOT NULL,
  UNIQUE (actor_id, app_id, tenant_key, request_id),
  UNIQUE (id, actor_id, app_id, tenant_key),
  FOREIGN KEY (agent_id, actor_id, app_id, tenant_key) REFERENCES persistent_agents(id, actor_id, app_id, tenant_key),
  FOREIGN KEY (source_id, actor_id, app_id, tenant_key) REFERENCES agent_inbox(id, actor_id, app_id, tenant_key)
);
CREATE INDEX IF NOT EXISTS viper_pro.persistent_agents_owner ON persistent_agents(actor_id, app_id, tenant_key, created_at);
CREATE INDEX IF NOT EXISTS viper_pro.agent_inbox_owner ON agent_inbox(actor_id, app_id, tenant_key, created_at);
CREATE INDEX IF NOT EXISTS viper_pro.agent_inbox_due ON agent_inbox(due_at, id) WHERE cancelled_at IS NULL;
`;

export const POSTGRES_MULTI_AGENT_DDL = MULTI_AGENT_DDL.replaceAll("REFERENCES ", "REFERENCES viper_pro.")
  .replaceAll("INDEX IF NOT EXISTS viper_pro.", "INDEX IF NOT EXISTS ")
  .replaceAll(" ON persistent_agents(", " ON viper_pro.persistent_agents(")
  .replaceAll(" ON agent_inbox(", " ON viper_pro.agent_inbox(")
  + "INSERT INTO viper_pro.schema_version(version) VALUES(5) ON CONFLICT DO NOTHING;";
