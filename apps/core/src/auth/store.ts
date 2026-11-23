import { randomUUID } from "node:crypto";
import type { createDatabasePool } from "viper-engine";
import { hashPassword, newToken, tokenDigest, type CredentialKind } from "./crypto.js";

type Pool = ReturnType<typeof createDatabasePool>;

export interface Account {
  readonly id: string; readonly username: string; readonly displayName: string;
  readonly role: "owner" | "user"; readonly actorId: string; readonly passwordHash: string;
}
export interface IssuedCredential { readonly token: string; readonly expiresAt: Date | null }

export const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
/** Browser sessions slide: each use (at most once per hour) pushes the expiry SESSION_TTL_MS into the future. */
export const SESSION_TTL_MS = 30 * 24 * 3600_000;
const TOUCH_EVERY_MS = 3600_000;

export class OwnerExistsError extends Error { constructor() { super("The owner account already exists"); } }

const ACCOUNT_COLUMNS = "a.id, a.username, a.display_name, a.role, a.actor_id, a.password_hash";
function account(row: Record<string, unknown>): Account {
  return { id: String(row.id), username: String(row.username), displayName: String(row.display_name),
    role: row.role === "owner" ? "owner" : "user", actorId: String(row.actor_id), passwordHash: String(row.password_hash) };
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

  /** Creates the single owner; a concurrent second attempt fails on the database's unique owner index. */
  async createOwner(input: { username: string; displayName: string; password: string; actorId: string }): Promise<Account> {
    if (!USERNAME.test(input.username)) throw new Error("Invalid username");
    const row = { id: randomUUID(), hash: await hashPassword(input.password) };
    try {
      await this.pool.query(`INSERT INTO viper_pro.accounts(id, username, display_name, password_hash, role, actor_id, created_at)
        VALUES ($1, $2, $3, $4, 'owner', $5, $6)`, [row.id, input.username, input.displayName.trim(), row.hash, input.actorId, new Date(this.now())]);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw new OwnerExistsError();
      throw error;
    }
    this.ownerCache = undefined;
    return (await this.owner())!;
  }

  async byUsername(username: string): Promise<Account | null> {
    const result = await this.pool.query(`SELECT ${ACCOUNT_COLUMNS} FROM viper_pro.accounts a WHERE a.username = $1 AND a.disabled_at IS NULL`, [username]);
    return result.rows[0] ? account(result.rows[0]) : null;
  }

  async setPassword(accountId: string, password: string): Promise<void> {
    await this.pool.query("UPDATE viper_pro.accounts SET password_hash = $2 WHERE id = $1", [accountId, await hashPassword(password)]);
    await this.pool.query("UPDATE viper_pro.credentials SET revoked_at = $2 WHERE account_id = $1 AND kind = 'session' AND revoked_at IS NULL", [accountId, new Date(this.now())]);
  }

  async issue(accountId: string, kind: CredentialKind, label?: string): Promise<IssuedCredential> {
    const token = newToken(kind);
    const expiresAt = kind === "session" ? new Date(this.now() + SESSION_TTL_MS) : null;
    await this.pool.query(`INSERT INTO viper_pro.credentials(token_sha256, account_id, kind, label, created_at, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6)`, [tokenDigest(token), accountId, kind, label ?? null, new Date(this.now()), expiresAt]);
    return { token, expiresAt };
  }

  /** The account behind a valid, unexpired, unrevoked credential; slides session expiry. */
  async identify(token: string): Promise<Account | null> {
    if (!/^vp[st]_[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const result = await this.pool.query(`SELECT ${ACCOUNT_COLUMNS}, c.token_sha256, c.kind, c.last_used_at, c.expires_at
      FROM viper_pro.credentials c JOIN viper_pro.accounts a ON a.id = c.account_id
      WHERE c.token_sha256 = $1 AND c.revoked_at IS NULL AND a.disabled_at IS NULL`, [tokenDigest(token)]);
    const row = result.rows[0];
    const now = this.now();
    if (!row || (row.expires_at && new Date(row.expires_at).getTime() <= now)) return null;
    if (!row.last_used_at || now - new Date(row.last_used_at).getTime() > TOUCH_EVERY_MS) await this.touch(row.token_sha256, row.kind, now);
    return account(row);
  }

  private async touch(digest: string, kind: string, now: number) {
    await this.pool.query("UPDATE viper_pro.credentials SET last_used_at = $2, expires_at = CASE WHEN kind = 'session' THEN $3::timestamptz ELSE expires_at END WHERE token_sha256 = $1",
      [digest, new Date(now), kind === "session" ? new Date(now + SESSION_TTL_MS) : null]);
  }

  async revoke(token: string): Promise<void> {
    await this.pool.query("UPDATE viper_pro.credentials SET revoked_at = $2 WHERE token_sha256 = $1 AND revoked_at IS NULL", [tokenDigest(token), new Date(this.now())]);
  }

  /** API tokens of an account (label, created, last used); the token itself is never readable again. */
  async apiTokens(accountId: string) {
    const result = await this.pool.query(`SELECT left(token_sha256, 12) AS id, label, created_at, last_used_at FROM viper_pro.credentials
      WHERE account_id = $1 AND kind = 'api' AND revoked_at IS NULL ORDER BY created_at`, [accountId]);
    return result.rows.map(row => ({ id: String(row.id), label: row.label as string | null, createdAt: row.created_at as Date, lastUsedAt: row.last_used_at as Date | null }));
  }

  async revokeApiToken(accountId: string, idPrefix: string): Promise<number> {
    if (!/^[a-f0-9]{12}$/.test(idPrefix)) return 0;
    const result = await this.pool.query(`UPDATE viper_pro.credentials SET revoked_at = $3 WHERE account_id = $1 AND kind = 'api'
      AND left(token_sha256, 12) = $2 AND revoked_at IS NULL`, [accountId, idPrefix, new Date(this.now())]);
    return result.rowCount ?? 0;
  }

  async setting(key: string): Promise<string | null> {
    const result = await this.pool.query("SELECT value FROM viper_pro.settings WHERE key = $1", [key]);
    return result.rows[0] ? String(result.rows[0].value) : null;
  }

  async saveSetting(key: string, value: string): Promise<void> {
    await this.pool.query(`INSERT INTO viper_pro.settings(key, value, updated_at) VALUES ($1, $2, $3)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`, [key, value, new Date(this.now())]);
  }

  /** Owner actor for an existing installation: keep the interim local owner's history (admin-dev) when it exists. */
  async ownerActorId(): Promise<string> {
    const result = await this.pool.query("SELECT 1 FROM viper_engine.conversations WHERE actor_id = 'admin-dev' LIMIT 1");
    return result.rowCount ? "admin-dev" : `owner-${randomUUID()}`;
  }
}
