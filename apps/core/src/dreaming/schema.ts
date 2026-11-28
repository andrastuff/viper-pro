const settingsColumns = `
  owner_key TEXT PRIMARY KEY NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('personal', 'installation_audit')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  body TEXT NOT NULL
`;

const runColumns = `
  id TEXT PRIMARY KEY NOT NULL,
  owner_key TEXT NOT NULL,
  settings_revision INTEGER NOT NULL,
  window_key TEXT NOT NULL,
  window_ends_at BIGINT NOT NULL,
  deadline_at BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'partial', 'failed', 'skipped', 'cancelled')),
  reason TEXT,
  lease_token TEXT,
  lease_until BIGINT,
  updated_at BIGINT NOT NULL,
  checkpoint TEXT,
  digest TEXT,
  UNIQUE (owner_key, window_key)
`;

export const SQLITE_DREAMING_DDL = `
CREATE TABLE viper_pro.dreaming_settings (${settingsColumns}) STRICT;
CREATE TABLE viper_pro.dreaming_runs (${runColumns.replaceAll("BIGINT", "INTEGER")}) STRICT;
CREATE INDEX viper_pro.dreaming_runs_recent ON dreaming_runs(owner_key, updated_at DESC, id DESC);
CREATE INDEX viper_pro.dreaming_leases ON dreaming_runs(status, lease_until);
CREATE INDEX viper_pro.dreaming_personal_enabled ON dreaming_settings(owner_key)
  WHERE mode = 'personal' AND enabled = 1;
`;

export const POSTGRES_DREAMING_DDL = `
CREATE TABLE IF NOT EXISTS viper_pro.dreaming_settings (${settingsColumns});
CREATE TABLE IF NOT EXISTS viper_pro.dreaming_runs (${runColumns});
CREATE INDEX IF NOT EXISTS dreaming_runs_recent ON viper_pro.dreaming_runs(owner_key, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS dreaming_leases ON viper_pro.dreaming_runs(status, lease_until);
CREATE INDEX IF NOT EXISTS dreaming_personal_enabled ON viper_pro.dreaming_settings(owner_key)
  WHERE mode = 'personal' AND enabled = 1;
INSERT INTO viper_pro.schema_version(version) VALUES(9) ON CONFLICT DO NOTHING;
`;
