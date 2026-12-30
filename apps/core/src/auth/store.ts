import { randomUUID } from "node:crypto";
import { hashPassword, newToken, tokenDigest, type CredentialKind } from "./crypto.js";

interface Pool {
  query(sql: string, values?: unknown[]): Promise<{ rows: readonly unknown[]; rowCount: number | null }>;
}

export type OnboardingStep = "model" | "profile";
export interface Account {
  readonly id: string; readonly username: string; readonly email: string | null; readonly displayName: string;
  readonly role: "owner" | "user"; readonly actorId: string; readonly passwordHash: string;
  /** Where onboarding continues; null once done. Only an onboarded account may use the chat API. */
  readonly onboardingStep: OnboardingStep | null; readonly onboarded: boolean;
}
export interface IssuedCredential { readonly token: string; readonly expiresAt: Date | null }

export const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Internal handle from the email's local part ("Ardi.M+x@duluin.com" -> "ardi.m-x"); "owner" when nothing usable. */
export function handleFromEmail(email: string): string {
  const slug = email.split("@")[0]!.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "").slice(0, 32);
  return USERNAME.test(slug) ? slug : "owner";
}
/** Browser sessions slide: each use (at most once per hour) pushes the expiry SESSION_TTL_MS into the future. */
export const SESSION_TTL_MS = 30 * 24 * 3600_000;
const TOUCH_EVERY_MS = 3600_000;

export class OwnerExistsError extends Error { constructor() { super("The owner account already exists"); } }

const ACCOUNT_COLUMNS = "a.id, a.username, a.email, a.display_name, a.role, a.actor_id, a.password_hash, a.onboarding_step, a.onboarded_at";
function dbRow(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) throw new Error("Invalid account database row");
  return Object.fromEntries(Object.entries(value));
}

function timestamp(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value !== "string") throw new Error("Invalid account timestamp");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid account timestamp");
  return date;
}

const iso = (time: number) => new Date(time).toISOString();

function account(value: unknown): Account {
  const row = dbRow(value);
  return { id: String(row.id), username: String(row.username), email: row.email ? String(row.email) : null, displayName: String(row.display_name),
    role: row.role === "owner" ? "owner" : "user", actorId: String(row.actor_id), passwordHash: String(row.password_hash),
    onboardingStep: row.onboarding_step === "model" || row.onboarding_step === "profile" ? row.onboarding_step : null, onboarded: row.onboarded_at != null };
}

/** Accounts, sessions, API tokens and settings in viper_pro (PLAN-AUTH-ONBOARDING P1). Times come from `now`. */
export class AuthStore {
  private ownerCache: Account | null | undefined;
  constructor(private readonly pool: Pool, private readonly now: () => number = Date.now) {}

  /** Owner actor from the cache filled by owner()/createOwner(); undefined until loaded at start. */
  cachedOwnerActor(): string | null | undefined { return this.ownerCache === undefined ? undefined : this.ownerCache?.actorId ?? null; }

  async owner(): Promise<Account | null> {
    if (this.ownerCache !== undefined) return this.ownerCache;
    const result = await this.pool.query(`SELECT ${ACCOUNT_COLUMNS} FROM viper_pro.accounts a WHERE a.role = 'owner' AND a.disabled_at IS NULL`);
    this.ownerCache = result.rows[0] ? account(result.rows[0]) : null;
    return this.ownerCache;
  }

  /**
   * Creates the single owner at onboarding step 1; the account is usable for onboarding only (step "model") until
   * completeOnboarding(). A concurrent second attempt fails on the database's unique owner index.
   */
  async createOwner(input: { email: string; displayName: string; password: string; actorId: string }): Promise<Account> {
    const email = input.email.trim().toLowerCase();
    if (!EMAIL.test(email)) throw new Error("Invalid email");
    const row = { id: randomUUID(), hash: await hashPassword(input.password) };
    const saved = await this.pool.query(`INSERT INTO viper_pro.accounts(id, username, email, display_name, password_hash, role, actor_id, created_at, onboarding_step)
      VALUES ($1, $2, $3, $4, $5, 'owner', $6, $7, 'model') ON CONFLICT DO NOTHING`,
    [row.id, handleFromEmail(email), email, input.displayName.trim().slice(0, 80) || handleFromEmail(email), row.hash, input.actorId, iso(this.now())]);
    if (saved.rowCount !== 1) throw new OwnerExistsError();
    this.ownerCache = undefined;
    return (await this.owner())!;
  }

  async byEmail(email: string): Promise<Account | null> {
    const result = await this.pool.query(`SELECT ${ACCOUNT_COLUMNS} FROM viper_pro.accounts a WHERE lower(a.email) = lower($1) AND a.disabled_at IS NULL`, [email.trim()]);
    return result.rows[0] ? account(result.rows[0]) : null;
  }

  async byActor(actorId: string): Promise<Account | null> {
    const result = await this.pool.query(`SELECT ${ACCOUNT_COLUMNS} FROM viper_pro.accounts a WHERE a.actor_id = $1 AND a.disabled_at IS NULL`, [actorId]);
    return result.rows[0] ? account(result.rows[0]) : null;
  }

  async byId(accountId: string): Promise<Account | null> {
    const result = await this.pool.query(`SELECT ${ACCOUNT_COLUMNS} FROM viper_pro.accounts a WHERE a.id = $1 AND a.disabled_at IS NULL`, [accountId]);
    return result.rows[0] ? account(result.rows[0]) : null;
  }

  /** A non-owner account without email or a known password: it acts only through API tokens issued on this machine. */
  async createServiceAccount(input: { username: string; displayName: string; actorId: string }): Promise<Account> {
    const id = randomUUID(), now = iso(this.now());
    await this.pool.query(`INSERT INTO viper_pro.accounts(id, username, display_name, password_hash, role, actor_id, created_at, onboarded_at)
      VALUES ($1, $2, $3, $4, 'user', $5, $6, $6)`,
    [id, input.username, input.displayName.trim().slice(0, 80) || input.username, await hashPassword(newToken("session")), input.actorId, now]);
    return (await this.byId(id))!;
  }

  /** Never touches the owner account. */
  async disableServiceAccount(accountId: string): Promise<boolean> {
    const result = await this.pool.query("UPDATE viper_pro.accounts SET disabled_at = $2 WHERE id = $1 AND role = 'user' AND disabled_at IS NULL", [accountId, iso(this.now())]);
    return result.rowCount === 1;
  }

  /** Same as byActor; name used by the Telegram channel. */
  byActorId(actorId: string): Promise<Account | null> { return this.byActor(actorId); }

  async expiringSessions(actorId: string) {
    const now = this.now();
    const found = await this.pool.query(`SELECT count(*) AS count, min(c.expires_at) AS "nextExpiry"
      FROM viper_pro.credentials c JOIN viper_pro.accounts a ON a.id=c.account_id
      WHERE a.actor_id=$1 AND a.disabled_at IS NULL AND c.kind='session' AND c.revoked_at IS NULL
      AND c.expires_at > $2 AND c.expires_at <= $3`, [actorId, iso(now), iso(now + 3 * 86400000)]);
    const row = dbRow(found.rows[0]);
    return { count: Number(row.count), nextExpiry: row.nextExpiry ? timestamp(row.nextExpiry).toISOString() : null };
  }

  async setOnboardingStep(accountId: string, step: OnboardingStep): Promise<void> {
    await this.pool.query("UPDATE viper_pro.accounts SET onboarding_step = $2 WHERE id = $1 AND onboarded_at IS NULL", [accountId, step]);
    this.ownerCache = undefined;
  }

  /** Last onboarding step: the name to show, then the account may use the chat. */
  async completeOnboarding(accountId: string, displayName: string): Promise<void> {
    await this.pool.query("UPDATE viper_pro.accounts SET display_name = $2, onboarding_step = NULL, onboarded_at = $3 WHERE id = $1",
      [accountId, displayName.trim().slice(0, 80), iso(this.now())]);
    this.ownerCache = undefined;
    await this.owner();
  }

  /** New password; signs out every browser session except `keepToken` (the one that made the change, if any). */
  async setPassword(accountId: string, password: string, keepToken?: string): Promise<void> {
    await this.pool.query("UPDATE viper_pro.accounts SET password_hash = $2 WHERE id = $1", [accountId, await hashPassword(password)]);
    await this.pool.query(`UPDATE viper_pro.credentials SET revoked_at = $2 WHERE account_id = $1 AND kind = 'session' AND revoked_at IS NULL
      AND token_sha256 <> $3`, [accountId, iso(this.now()), keepToken ? tokenDigest(keepToken) : ""]);
  }

  async setDisplayName(accountId: string, displayName: string): Promise<void> {
    await this.pool.query("UPDATE viper_pro.accounts SET display_name = $2 WHERE id = $1", [accountId, displayName.trim().slice(0, 80)]);
    this.ownerCache = undefined;
  }

  async issue(accountId: string, kind: CredentialKind, label?: string): Promise<IssuedCredential> {
    const token = newToken(kind);
    const expiresAt = kind === "session" ? new Date(this.now() + SESSION_TTL_MS) : null;
    await this.pool.query(`INSERT INTO viper_pro.credentials(token_sha256, account_id, kind, label, created_at, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6)`, [tokenDigest(token), accountId, kind, label ?? null, iso(this.now()), expiresAt?.toISOString() ?? null]);
    return { token, expiresAt };
  }

  /** The account behind a valid, unexpired, unrevoked credential; slides session expiry. */
  async identify(token: string): Promise<Account | null> {
    if (!/^vp[st]_[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const result = await this.pool.query(`SELECT ${ACCOUNT_COLUMNS}, c.token_sha256, c.kind, c.last_used_at, c.expires_at
      FROM viper_pro.credentials c JOIN viper_pro.accounts a ON a.id = c.account_id
      WHERE c.token_sha256 = $1 AND c.revoked_at IS NULL AND a.disabled_at IS NULL`, [tokenDigest(token)]);
    if (result.rows[0] === undefined) return null;
    const row = dbRow(result.rows[0]);
    const now = this.now();
    if (row.expires_at !== null && timestamp(row.expires_at).getTime() <= now) return null;
    if (row.last_used_at === null || now - timestamp(row.last_used_at).getTime() > TOUCH_EVERY_MS) {
      await this.touch(String(row.token_sha256), String(row.kind), now);
    }
    return account(row);
  }

  private async touch(digest: string, kind: string, now: number) {
    await this.pool.query("UPDATE viper_pro.credentials SET last_used_at = $2, expires_at = CASE WHEN kind = 'session' THEN $3 ELSE expires_at END WHERE token_sha256 = $1",
      [digest, iso(now), kind === "session" ? iso(now + SESSION_TTL_MS) : null]);
  }

  async revoke(token: string): Promise<void> {
    await this.pool.query("UPDATE viper_pro.credentials SET revoked_at = $2 WHERE token_sha256 = $1 AND revoked_at IS NULL", [tokenDigest(token), iso(this.now())]);
  }

  /** API tokens of an account (label, created, last used); the token itself is never readable again. */
  apiTokens(accountId: string) { return this.credentials(accountId, "api"); }
  revokeApiToken(accountId: string, idPrefix: string) { return this.revokeCredential(accountId, "api", idPrefix); }

  /** Signed-in browsers (unexpired sessions); `current` marks the one holding `currentToken`. */
  async sessions(accountId: string, currentToken: string) {
    const current = tokenDigest(currentToken).slice(0, 12);
    return (await this.credentials(accountId, "session")).map(session => ({ ...session, current: session.id === current }));
  }

  /** Signs out one browser session; never the caller's own (that is sign-out). */
  revokeSession(accountId: string, idPrefix: string, currentToken: string) {
    return idPrefix === tokenDigest(currentToken).slice(0, 12) ? Promise.resolve(0) : this.revokeCredential(accountId, "session", idPrefix);
  }

  /** Signs out every other browser session of the account. */
  async revokeOtherSessions(accountId: string, currentToken: string): Promise<number> {
    const result = await this.pool.query(`UPDATE viper_pro.credentials SET revoked_at = $2 WHERE account_id = $1 AND kind = 'session'
      AND revoked_at IS NULL AND token_sha256 <> $3`, [accountId, iso(this.now()), tokenDigest(currentToken)]);
    return result.rowCount ?? 0;
  }

  private async credentials(accountId: string, kind: CredentialKind) {
    const result = await this.pool.query(`SELECT substr(token_sha256, 1, 12) AS id, label, created_at, last_used_at FROM viper_pro.credentials
      WHERE account_id = $1 AND kind = $2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > $3) ORDER BY created_at`,
      [accountId, kind, iso(this.now())]);
    return result.rows.map(value => {
      const row = dbRow(value);
      return { id: String(row.id), label: row.label === null ? null : String(row.label), createdAt: timestamp(row.created_at),
        lastUsedAt: row.last_used_at === null ? null : timestamp(row.last_used_at) };
    });
  }

  private async revokeCredential(accountId: string, kind: CredentialKind, idPrefix: string): Promise<number> {
    if (!/^[a-f0-9]{12}$/.test(idPrefix)) return 0;
    const result = await this.pool.query(`UPDATE viper_pro.credentials SET revoked_at = $4 WHERE account_id = $1 AND kind = $2
      AND substr(token_sha256, 1, 12) = $3 AND revoked_at IS NULL`, [accountId, kind, idPrefix, iso(this.now())]);
    return result.rowCount ?? 0;
  }

  async setting(key: string): Promise<string | null> {
    const result = await this.pool.query("SELECT value FROM viper_pro.settings WHERE key = $1", [key]);
    return result.rows[0] === undefined ? null : String(dbRow(result.rows[0]).value);
  }

  async settingsWithPrefix(prefix: string): Promise<string[]> {
    const result = await this.pool.query("SELECT value FROM viper_pro.settings WHERE key LIKE $1 ORDER BY key", [prefix + "%"]);
    return result.rows.map(row => String(dbRow(row).value));
  }

  async saveSetting(key: string, value: string): Promise<void> {
    await this.pool.query(`INSERT INTO viper_pro.settings(key, value, updated_at) VALUES ($1, $2, $3)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`, [key, value, iso(this.now())]);
  }

  async initializeSetting(key: string, value: string): Promise<void> {
    await this.pool.query(`INSERT INTO viper_pro.settings(key, value, updated_at) VALUES ($1, $2, $3)
      ON CONFLICT (key) DO NOTHING`, [key, value, iso(this.now())]);
  }

  async deleteSetting(key: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM viper_pro.settings WHERE key = $1", [key]);
    return (result.rowCount ?? 0) > 0;
  }

  /** Owner actor for an existing installation: keep the interim local owner's history (admin-dev) when it exists. */
  async ownerActorId(): Promise<string> {
    const result = await this.pool.query("SELECT 1 FROM viper_engine.conversations WHERE actor_id = 'admin-dev' LIMIT 1");
    return result.rowCount ? "admin-dev" : `owner-${randomUUID()}`;
  }
}
