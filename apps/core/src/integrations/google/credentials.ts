import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import {
  authorizationUrl, clientFromEnv, exchangeCode, GoogleOAuthError, newState, newVerifier, refreshAccess, revoke, servicesIn,
  type GoogleClient, type GoogleService, type PendingAuthorization,
} from "./oauth.js";

/**
 * The owner's Google OAuth client and connection, sealed with the same SecretBox as the model API keys
 * (viper_pro.settings). The refresh token is the only long-lived secret; access tokens live in memory only.
 */
const CLIENT_KEY = "google.client";
const legacyKey = (accountId: string) => `google.connection.${accountId}`;
const listKey = (accountId: string) => `google.connections.${accountId}`;
const PENDING_MS = 10 * 60_000;

export interface Connection { readonly refreshToken: string; readonly scopes: string[]; readonly email: string | null; readonly connectedAt: string }
/** Every Google account one Viper account has connected; `default` (an email) is used when a tool names no account. */
export interface ConnectionList { readonly default: string | null; readonly items: readonly Connection[] }
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
type Fetch = typeof fetch;
const cacheKey = (accountId: string, email: string | null) => `${accountId}:${(email ?? "").toLowerCase()}`;

export class GoogleCredentials {
  private readonly pending = new Map<string, PendingAuthorization & { accountId: string; expiresAt: number }>();
  private readonly access = new Map<string, { token: string; expiresAt: number }>();

  constructor(private readonly store: Pick<AuthStore, "setting" | "saveSetting">, private readonly box: SecretBox,
    private readonly fetcher: Fetch = fetch, private readonly now: () => number = Date.now,
    private readonly env: NodeJS.ProcessEnv = process.env) {}

  /** The server-wide client from the environment, when the admin set one (users never see or change it). */
  shared(): GoogleClient | null { return clientFromEnv(this.env); }

  async client(): Promise<GoogleClient | null> { return this.shared() ?? this.read<GoogleClient>(CLIENT_KEY); }

  async saveClient(client: GoogleClient): Promise<void> {
    if (this.shared()) throw new GoogleOAuthError("CLIENT_MANAGED", "This server uses a shared Google client set by the administrator.");
    await this.store.saveSetting(CLIENT_KEY, this.box.seal(JSON.stringify(client)));
  }

  /** Removing the client also ends the connection: its refresh token only works with that client. */
  async removeClient(accountId: string): Promise<void> {
    if (this.shared()) throw new GoogleOAuthError("CLIENT_MANAGED", "This server uses a shared Google client set by the administrator.");
    await this.disconnect(accountId);
    await this.store.saveSetting(CLIENT_KEY, "");
  }

  /** All connected Google accounts; a pre-multi-account single connection is read as a one-item list. */
  async list(accountId: string): Promise<ConnectionList> {
    const stored = await this.read<ConnectionList>(listKey(accountId));
    if (stored) return stored;
    const legacy = await this.read<Connection>(legacyKey(accountId));
    return legacy ? { default: legacy.email, items: [legacy] } : { default: null, items: [] };
  }

  /** The named account (by email), or the default one when no email is given; null when it is not connected. */
  async connection(accountId: string, email?: string): Promise<Connection | null> {
    const { default: preferred, items } = await this.list(accountId);
    if (email) return items.find((item) => same(item.email, email)) ?? null;
    return items.find((item) => same(item.email, preferred)) ?? items[0] ?? null;
  }

  async setDefault(accountId: string, email: string): Promise<void> {
    const current = await this.list(accountId);
    const match = current.items.find((item) => same(item.email, email));
    if (!match) throw new GoogleOAuthError("GOOGLE_NOT_CONNECTED", "That Google account is not connected.");
    await this.write(accountId, { default: match.email, items: current.items });
  }

  private async write(accountId: string, value: ConnectionList): Promise<void> {
    if (value.items.length === 0) await this.store.saveSetting(listKey(accountId), "");
    else await this.store.saveSetting(listKey(accountId), this.box.seal(JSON.stringify(value)));
    await this.store.saveSetting(legacyKey(accountId), ""); // the list supersedes the old single-connection record
  }

  /** Starts a sign-in: returns the Google URL; the state ties the answer to this account for 10 minutes. */
  async begin(accountId: string, services: readonly GoogleService[], redirectUri: string): Promise<string> {
    const client = await this.client();
    if (!client) throw new GoogleOAuthError("GOOGLE_CLIENT_MISSING", "Add your Google OAuth client first.");
    this.sweep();
    const state = newState(); const verifier = newVerifier();
    this.pending.set(state, { accountId, verifier, redirectUri, services, expiresAt: this.now() + PENDING_MS });
    return authorizationUrl(client, redirectUri, services, state, verifier);
  }

  /** Finishes a sign-in started by the same account; stores the sealed refresh token. */
  async complete(accountId: string, code: string, state: string): Promise<Connection> {
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.accountId !== accountId || pending.expiresAt < this.now()) {
      throw new GoogleOAuthError("GOOGLE_STATE_INVALID", "This sign-in expired or was started elsewhere. Start connecting again.");
    }
    const client = await this.client();
    if (!client) throw new GoogleOAuthError("GOOGLE_CLIENT_MISSING", "The Google OAuth client was removed meanwhile.");
    const grant = await exchangeCode(client, code, pending, this.fetcher, this.now);
    // include_granted_scopes: Google returns the union per Google account, so earlier services stay granted.
    const connection: Connection = { refreshToken: grant.refreshToken, scopes: grant.scopes, email: grant.email, connectedAt: new Date(this.now()).toISOString() };
    const current = await this.list(accountId);
    const items = [...current.items.filter((item) => !same(item.email, connection.email)), connection];
    await this.write(accountId, { default: current.items.length && current.default ? current.default : connection.email, items });
    this.access.set(cacheKey(accountId, connection.email), { token: grant.accessToken, expiresAt: grant.expiresAt });
    return connection;
  }

  /** Disconnects one account (by email) or, without an email, every connected account. */
  async disconnect(accountId: string, email?: string): Promise<void> {
    const current = await this.list(accountId);
    const removed = email ? current.items.filter((item) => same(item.email, email)) : current.items;
    if (removed.length === 0) return;
    const kept = current.items.filter((item) => !removed.includes(item));
    for (const item of removed) { this.access.delete(cacheKey(accountId, item.email)); await revoke(item.refreshToken, this.fetcher); }
    const preferred = kept.some((item) => same(item.email, current.default)) ? current.default : (kept[0]?.email ?? null);
    await this.write(accountId, { default: preferred, items: kept });
  }

  /**
   * A valid access token for Google APIs (used by Viper's Google tools), refreshed a minute before expiry; also
   * checks that the services needed were granted. `email` picks the account; the default account is used otherwise.
   */
  async accessToken(accountId: string, needs: readonly GoogleService[] = [], rejected?: string, email?: string): Promise<string> {
    const connection = await this.usable(accountId, needs, email);
    const client = await this.client();
    if (!client) throw new GoogleOAuthError("GOOGLE_CLIENT_MISSING", "The Google OAuth client is missing.");
    const key = cacheKey(accountId, connection.email);
    const cached = this.access.get(key);
    if (cached && cached.token !== rejected && cached.expiresAt - 60_000 > this.now()) return cached.token;
    const fresh = await refreshAccess(client, connection.refreshToken, this.fetcher, this.now);
    if (fresh.rotatedRefreshToken && fresh.rotatedRefreshToken !== connection.refreshToken) await this.rotate(accountId, connection, fresh.rotatedRefreshToken);
    this.access.set(key, { token: fresh.accessToken, expiresAt: fresh.expiresAt });
    return fresh.accessToken;
  }

  /** The connection a call may use: connected, and granted every service the call needs. */
  private async usable(accountId: string, needs: readonly GoogleService[], email?: string): Promise<Connection> {
    const connection = await this.connection(accountId, email);
    if (!connection) {
      throw new GoogleOAuthError("GOOGLE_NOT_CONNECTED", email ? `Google account ${email} is not connected. Connect it in Settings → Plugins.` : "Google is not connected. Connect it in Settings → Plugins.");
    }
    const missing = needs.filter((service) => !servicesIn(connection.scopes).includes(service));
    if (missing.length) throw new GoogleOAuthError("GOOGLE_SCOPE_MISSING", `Google access for ${missing.join(", ")} was not granted${connection.email ? ` for ${connection.email}` : ""}. Enable it in Settings → Plugins.`);
    return connection;
  }

  private async rotate(accountId: string, connection: Connection, refreshToken: string): Promise<void> {
    const current = await this.list(accountId);
    await this.write(accountId, { default: current.default, items: current.items.map((item) => (same(item.email, connection.email) ? { ...item, refreshToken } : item)) });
  }

  private async read<T>(key: string): Promise<T | null> {
    const sealed = await this.store.setting(key);
    if (!sealed) return null;
    try { return JSON.parse(this.box.open(sealed)) as T; }
    catch {
      console.error(JSON.stringify({ event: "viper_pro_google_secret_unreadable", key, hint: "VIPER_SECRET_KEY changed; add the Google client again" }));
      return null;
    }
  }

  private sweep(): void { for (const [state, item] of this.pending) if (item.expiresAt < this.now()) this.pending.delete(state); }
}
