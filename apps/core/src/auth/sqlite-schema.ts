/** SQLite standalone accounts; timestamps use UTC ISO strings so ordering is stable. */
export const SQLITE_AUTH_SCHEMA = `
CREATE TABLE viper_pro.accounts (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL UNIQUE CHECK (length(username) BETWEEN 3 AND 32
    AND substr(username, 1, 1) GLOB '[a-z0-9]' AND username NOT GLOB '*[^a-z0-9._-]*'),
  email TEXT CHECK (email IS NULL OR (instr(email, '@') > 1 AND email NOT GLOB '* *')),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','user')), actor_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL, disabled_at TEXT,
  onboarding_step TEXT CHECK (onboarding_step IS NULL OR onboarding_step IN ('model','profile')),
  onboarded_at TEXT
) STRICT;
CREATE UNIQUE INDEX viper_pro.accounts_single_owner ON accounts(role) WHERE role = 'owner';
CREATE UNIQUE INDEX viper_pro.accounts_email_unique ON accounts(lower(email));
CREATE TABLE viper_pro.credentials (
  token_sha256 TEXT PRIMARY KEY NOT NULL CHECK (length(token_sha256) = 64 AND token_sha256 NOT GLOB '*[^0-9a-f]*'),
  account_id TEXT NOT NULL REFERENCES accounts(id), kind TEXT NOT NULL CHECK (kind IN ('session','api')),
  label TEXT CHECK (label IS NULL OR length(label) BETWEEN 1 AND 60),
  created_at TEXT NOT NULL, expires_at TEXT, last_used_at TEXT, revoked_at TEXT
) STRICT;
CREATE INDEX viper_pro.credentials_account ON credentials(account_id, kind);
CREATE TABLE viper_pro.settings (
  key TEXT PRIMARY KEY NOT NULL CHECK (length(key) BETWEEN 1 AND 80 AND key NOT GLOB '*[^a-z0-9._-]*'),
  value TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
`;
