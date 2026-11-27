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
const connectionKey = (accountId: string) => `google.connection.${accountId}`;
const PENDING_MS = 10 * 60_000;

export interface Connection { readonly refreshToken: string; readonly scopes: string[]; readonly email: string | null; readonly connectedAt: string }
type Fetch = typeof fetch;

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

  async connection(accountId: string): Promise<Connection | null> { return this.read<Connection>(connectionKey(accountId)); }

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
    const previous = await this.connection(accountId);
    // include_granted_scopes: Google returns the union, so earlier services stay granted.
    const connection: Connection = { refreshToken: grant.refreshToken, scopes: grant.scopes, email: grant.email ?? previous?.email ?? null,
      connectedAt: new Date(this.now()).toISOString() };
    await this.store.saveSetting(connectionKey(accountId), this.box.seal(JSON.stringify(connection)));
    this.access.set(accountId, { token: grant.accessToken, expiresAt: grant.expiresAt });
    return connection;
  }

  async disconnect(accountId: string): Promise<void> {
    const connection = await this.connection(accountId);
    this.access.delete(accountId);
    if (!connection) return;
    await revoke(connection.refreshToken, this.fetcher);
    await this.store.saveSetting(connectionKey(accountId), "");
  }

  /**
   * A valid access token for Google APIs (used by Viper's Google tools), refreshed a minute before expiry; also
   * checks that the services needed were granted.
   */
  async accessToken(accountId: string, needs: readonly GoogleService[] = [], rejected?: string): Promise<string> {
    const connection = await this.connection(accountId);
    if (!connection) throw new GoogleOAuthError("GOOGLE_NOT_CONNECTED", "Google is not connected. Connect it in Settings → Plugins.");
    const missing = needs.filter((service) => !servicesIn(connection.scopes).includes(service));
    if (missing.length) throw new GoogleOAuthError("GOOGLE_SCOPE_MISSING", `Google access for ${missing.join(", ")} was not granted. Enable it in Settings → Plugins.`);
    const client = await this.client();
    if (!client) throw new GoogleOAuthError("GOOGLE_CLIENT_MISSING", "The Google OAuth client is missing.");
    const cached = this.access.get(accountId);
    if (cached && cached.token !== rejected && cached.expiresAt - 60_000 > this.now()) return cached.token;
    const fresh = await refreshAccess(client, connection.refreshToken, this.fetcher, this.now);
    if (fresh.rotatedRefreshToken && fresh.rotatedRefreshToken !== connection.refreshToken) {
      await this.store.saveSetting(connectionKey(accountId), this.box.seal(JSON.stringify({ ...connection, refreshToken: fresh.rotatedRefreshToken })));
    }
    this.access.set(accountId, { token: fresh.accessToken, expiresAt: fresh.expiresAt });
    return fresh.accessToken;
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
