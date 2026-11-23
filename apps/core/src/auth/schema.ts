/**
 * Accounts and credentials (PLAN-AUTH-ONBOARDING P1). Schema version 2 of viper_pro.
 * - One owner per installation, enforced by the database (partial unique index), not only by code.
 * - Credentials are stored as SHA-256 of the token: a database leak does not reveal usable sessions or API tokens.
 * - Settings hold encrypted values (model API keys from the setup wizard), see crypto-box.ts.
 */
export const AUTH_TABLES = ["accounts", "credentials", "settings"] as const;

export const AUTH_DDL = `
CREATE TABLE IF NOT EXISTS viper_pro.accounts(
 id uuid PRIMARY KEY,
 username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
 display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
 password_hash text NOT NULL,
 role text NOT NULL CHECK (role IN ('owner','user')),
 actor_id text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL,
 disabled_at timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_single_owner ON viper_pro.accounts(role) WHERE role = 'owner';
CREATE TABLE IF NOT EXISTS viper_pro.credentials(
 token_sha256 text PRIMARY KEY CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
 account_id uuid NOT NULL REFERENCES viper_pro.accounts(id),
 kind text NOT NULL CHECK (kind IN ('session','api')),
 label text CHECK (label IS NULL OR length(label) BETWEEN 1 AND 60),
 created_at timestamptz NOT NULL,
 expires_at timestamptz,
 last_used_at timestamptz,
 revoked_at timestamptz);
CREATE INDEX IF NOT EXISTS credentials_account ON viper_pro.credentials(account_id, kind);
CREATE TABLE IF NOT EXISTS viper_pro.settings(
 key text PRIMARY KEY CHECK (key ~ '^[a-z0-9._-]{1,80}$'),
 value text NOT NULL,
 updated_at timestamptz NOT NULL);
INSERT INTO viper_pro.schema_version(version) VALUES(2) ON CONFLICT DO NOTHING;`;

/**
 * Schema version 3: sign-in by email and resumable onboarding (account -> model -> profile). The account exists after
 * step 1; onboarding_step remembers where to continue after a sign-in; only onboarded_at unlocks the chat API.
 */
export const AUTH_DDL_V3 = `
ALTER TABLE viper_pro.accounts ADD COLUMN IF NOT EXISTS email text CHECK (email IS NULL OR email ~ '^[^@ ]+@[^@ ]+$');
ALTER TABLE viper_pro.accounts ADD COLUMN IF NOT EXISTS onboarding_step text CHECK (onboarding_step IS NULL OR onboarding_step IN ('model','profile'));
ALTER TABLE viper_pro.accounts ADD COLUMN IF NOT EXISTS onboarded_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_unique ON viper_pro.accounts(lower(email));
UPDATE viper_pro.accounts SET onboarded_at = created_at WHERE email IS NULL AND onboarded_at IS NULL AND onboarding_step IS NULL;
INSERT INTO viper_pro.schema_version(version) VALUES(3) ON CONFLICT DO NOTHING;`;
