export const MULTI_AGENT_TABLES = ["persistent_agents", "agent_inbox", "agent_schedules", "agent_deliveries"] as const;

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

// This table is a recoverable index. The inbox remains the source of task identity and cancellation.
export const SQLITE_AGENT_PENDING_DDL = `
CREATE TABLE viper_pro.agent_pending (
  task_id TEXT PRIMARY KEY NOT NULL REFERENCES agent_inbox(id),
  due_at TEXT NOT NULL
);
CREATE INDEX viper_pro.agent_pending_due ON agent_pending(due_at, task_id);
INSERT INTO viper_pro.agent_pending(task_id,due_at)
  SELECT id,due_at FROM viper_pro.agent_inbox WHERE cancelled_at IS NULL;
`;

export const POSTGRES_AGENT_PENDING_DDL = `
CREATE TABLE IF NOT EXISTS viper_pro.agent_pending (
  task_id TEXT PRIMARY KEY NOT NULL REFERENCES viper_pro.agent_inbox(id),
  due_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_pending_due ON viper_pro.agent_pending(due_at, task_id);
INSERT INTO viper_pro.agent_pending(task_id,due_at)
  SELECT id,due_at FROM viper_pro.agent_inbox WHERE cancelled_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM viper_pro.schema_version WHERE version=6) ON CONFLICT DO NOTHING;
INSERT INTO viper_pro.schema_version(version) VALUES(6) ON CONFLICT DO NOTHING;
`;

export const SQLITE_AGENT_SCHEDULES_DDL = `
CREATE TABLE viper_pro.agent_schedules (
  id TEXT PRIMARY KEY NOT NULL,
  agent_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  app_id TEXT NOT NULL,
  tenant_key TEXT NOT NULL,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL CHECK (interval_minutes >= 5),
  next_run_at TEXT NOT NULL,
  last_run_at TEXT,
  last_task_id TEXT,
  notify_channel TEXT NOT NULL DEFAULT 'none' CHECK (notify_channel IN ('none','telegram','email','both')),
  notify_target TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  FOREIGN KEY (agent_id, actor_id, app_id, tenant_key) REFERENCES persistent_agents(id, actor_id, app_id, tenant_key)
);
CREATE INDEX viper_pro.agent_schedules_owner ON agent_schedules(actor_id, app_id, tenant_key, agent_id);
CREATE INDEX viper_pro.agent_schedules_due ON agent_schedules(enabled, next_run_at);
CREATE TABLE viper_pro.agent_deliveries (
  task_id TEXT PRIMARY KEY NOT NULL REFERENCES agent_inbox(id),
  schedule_name TEXT NOT NULL,
  notify_channel TEXT NOT NULL,
  notify_target TEXT,
  delivered_at TEXT,
  error TEXT
);
`;

export const POSTGRES_AGENT_SCHEDULES_DDL = `
CREATE TABLE IF NOT EXISTS viper_pro.agent_schedules (
  id TEXT PRIMARY KEY NOT NULL,
  agent_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  app_id TEXT NOT NULL,
  tenant_key TEXT NOT NULL,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL CHECK (interval_minutes >= 5),
  next_run_at TEXT NOT NULL,
  last_run_at TEXT,
  last_task_id TEXT,
  notify_channel TEXT NOT NULL DEFAULT 'none' CHECK (notify_channel IN ('none','telegram','email','both')),
  notify_target TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  FOREIGN KEY (agent_id, actor_id, app_id, tenant_key) REFERENCES viper_pro.persistent_agents(id, actor_id, app_id, tenant_key)
);
CREATE INDEX IF NOT EXISTS agent_schedules_owner ON viper_pro.agent_schedules(actor_id, app_id, tenant_key, agent_id);
CREATE INDEX IF NOT EXISTS agent_schedules_due ON viper_pro.agent_schedules(enabled, next_run_at);
CREATE TABLE IF NOT EXISTS viper_pro.agent_deliveries (
  task_id TEXT PRIMARY KEY NOT NULL REFERENCES viper_pro.agent_inbox(id),
  schedule_name TEXT NOT NULL,
  notify_channel TEXT NOT NULL,
  notify_target TEXT,
  delivered_at TEXT,
  error TEXT
);
INSERT INTO viper_pro.schema_version(version) VALUES(7) ON CONFLICT DO NOTHING;
`;
