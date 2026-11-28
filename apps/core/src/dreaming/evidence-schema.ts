const sourceColumns = `
  owner_key TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  granted_at BIGINT NOT NULL,
  position BIGINT NOT NULL DEFAULT 0 CHECK (position >= 0),
  PRIMARY KEY (owner_key, conversation_id)
`;

export const SQLITE_DREAMING_SOURCES_DDL = `
CREATE TABLE viper_pro.dreaming_sources (${sourceColumns.replaceAll("BIGINT", "INTEGER")}) STRICT;
`;

export const POSTGRES_DREAMING_SOURCES_DDL = `
CREATE TABLE IF NOT EXISTS viper_pro.dreaming_sources (${sourceColumns});
INSERT INTO viper_pro.schema_version(version) VALUES(10) ON CONFLICT DO NOTHING;
`;
