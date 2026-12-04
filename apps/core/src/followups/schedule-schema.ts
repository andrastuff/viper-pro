const tables = `
CREATE TABLE IF NOT EXISTS viper_pro.schedules (
  id TEXT PRIMARY KEY NOT NULL, actor_id TEXT NOT NULL, app_id TEXT NOT NULL, tenant_key TEXT NOT NULL,
  conversation_id TEXT NOT NULL, source_run_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('once','recurring')),
  cron TEXT, run_at TEXT, timezone TEXT NOT NULL, prompt TEXT NOT NULL, provider TEXT, model TEXT, effort TEXT,
  max_tokens_per_run INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','paused','cancelled','done')),
  next_run_at TEXT, created_at TEXT NOT NULL, approved_at TEXT NOT NULL, request_key TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS viper_pro.schedule_runs (
  schedule_id TEXT NOT NULL REFERENCES viper_pro.schedules(id), due_at TEXT NOT NULL,
  followup_id TEXT NOT NULL UNIQUE REFERENCES viper_pro.followups(id), PRIMARY KEY(schedule_id, due_at)
);
CREATE TABLE IF NOT EXISTS viper_pro.schedule_controls (
  actor_id TEXT NOT NULL, app_id TEXT NOT NULL, tenant_key TEXT NOT NULL, enabled INTEGER NOT NULL,
  PRIMARY KEY(actor_id, app_id, tenant_key)
);`;

const indexes = `
CREATE INDEX IF NOT EXISTS viper_pro.schedules_due ON schedules(status, next_run_at);
CREATE INDEX IF NOT EXISTS viper_pro.schedules_owner ON schedules(actor_id, app_id, tenant_key, status);`;

export const SQLITE_SCHEDULE_DDL = `${tables.replaceAll("REFERENCES viper_pro.", "REFERENCES ")}
ALTER TABLE viper_pro.followups ADD COLUMN token_budget INTEGER;
${indexes}`;

export const SQLITE_SCHEDULE_DELIVERY_DDL = `
ALTER TABLE viper_pro.schedules ADD COLUMN target TEXT NOT NULL DEFAULT 'chat' CHECK(target IN ('chat','email','telegram'));
ALTER TABLE viper_pro.schedules ADD COLUMN recipient TEXT;
ALTER TABLE viper_pro.schedule_runs ADD COLUMN delivery_started_at TEXT;
ALTER TABLE viper_pro.schedule_runs ADD COLUMN delivered_at TEXT;
ALTER TABLE viper_pro.schedule_runs ADD COLUMN delivery_error TEXT;
`;

export const POSTGRES_SCHEDULE_DDL = `${tables}
ALTER TABLE viper_pro.followups ADD COLUMN IF NOT EXISTS token_budget INTEGER;
${indexes.replaceAll("EXISTS viper_pro.", "EXISTS ").replaceAll(" ON schedules(", " ON viper_pro.schedules(")}
INSERT INTO viper_pro.schema_version(version) VALUES(12) ON CONFLICT DO NOTHING;
${SQLITE_SCHEDULE_DELIVERY_DDL.replaceAll("ADD COLUMN ", "ADD COLUMN IF NOT EXISTS ")}
INSERT INTO viper_pro.schema_version(version) VALUES(13) ON CONFLICT DO NOTHING;`;
