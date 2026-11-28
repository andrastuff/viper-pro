const columns = `
  owner_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  id TEXT NOT NULL UNIQUE,
  run_id TEXT NOT NULL REFERENCES dreaming_runs(id),
  body TEXT NOT NULL,
  grants TEXT NOT NULL,
  PRIMARY KEY (owner_key, fingerprint)
`;

export const SQLITE_DREAMING_PROPOSALS_DDL = `
ALTER TABLE viper_pro.dreaming_sources ADD COLUMN last_scanned_at INTEGER NOT NULL DEFAULT 0;
CREATE TABLE viper_pro.dreaming_proposals (${columns}) STRICT;
CREATE INDEX viper_pro.dreaming_proposals_run ON dreaming_proposals(owner_key, run_id, id);
CREATE INDEX viper_pro.dreaming_sources_scan ON dreaming_sources(owner_key, last_scanned_at, conversation_id);
`;

export const POSTGRES_DREAMING_PROPOSALS_DDL = `
ALTER TABLE viper_pro.dreaming_sources ADD COLUMN IF NOT EXISTS last_scanned_at BIGINT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS viper_pro.dreaming_proposals (${columns.replace(
  "REFERENCES dreaming_runs(id)", "REFERENCES viper_pro.dreaming_runs(id)",
)});
CREATE INDEX IF NOT EXISTS dreaming_proposals_run ON viper_pro.dreaming_proposals(owner_key, run_id, id);
CREATE INDEX IF NOT EXISTS dreaming_sources_scan ON viper_pro.dreaming_sources(owner_key, last_scanned_at, conversation_id);
INSERT INTO viper_pro.schema_version(version) VALUES(11) ON CONFLICT DO NOTHING;
`;
