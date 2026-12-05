import { randomBytes } from "node:crypto";
import { auth, discoverOAuthServerInfo, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import type { ExternalMcpServer } from "./config.js";

/**
 * Standard MCP authorization (OAuth 2.1, as Claude and ChatGPT connectors do it) for remote MCP servers. The MCP SDK
 * runs the protocol: protected-resource and authorization-server discovery, dynamic client registration (or the
 * owner's client id), PKCE, code exchange and refresh. This class only keeps its state: the registered client and the
 * tokens per account and server, sealed with the SecretBox in viper_pro.settings; PKCE verifiers and states live in
 * memory for 10 minutes. Access tokens are cached in memory and refreshed a minute before they expire.
 */
const PENDING_MS = 10 * 60_000;
const EARLY_REFRESH_MS = 60_000;
const grantKey = (accountId: string, serverId: string) => `mcp.oauth.${accountId}.${serverId}`;
const clientSecretKey = (serverId: string) => `mcp.oauth.client-secret.${serverId}`;

interface Grant {
  readonly redirectUrl?: string;
  readonly client?: OAuthClientInformationMixed;
  readonly tokens?: OAuthTokens;
  readonly obtainedAt?: number;
}
interface Pending { readonly accountId: string; readonly server: ExternalMcpServer; readonly redirectUrl: string; verifier?: string; readonly expiresAt: number }

export class McpLoginRequired extends Error {
  constructor(serverId: string) { super(`Server MCP '${serverId}' perlu login ulang.`); this.name = "McpLoginRequired"; }
}

type Store = Pick<AuthStore, "setting" | "saveSetting">;

export class McpOAuth {
  private readonly pending = new Map<string, Pending>();
  private readonly cache = new Map<string, Grant>();

  constructor(private readonly store: Store, private readonly box: SecretBox,
    private readonly fetchFn: typeof fetch = fetch, private readonly now: () => number = Date.now) {}

  /** Signed in (tokens kept) for this account and server. */
  async connected(accountId: string, server: ExternalMcpServer): Promise<boolean> {
    return (await this.grant(accountId, server.id)).tokens !== undefined;
  }

  /** The owner's own OAuth client secret, for servers without dynamic registration (sealed, never in the config file). */
  async saveClientSecret(serverId: string, secret: string | undefined): Promise<void> {
    await this.store.saveSetting(clientSecretKey(serverId), secret ? this.box.seal(secret) : "");
  }

  /** Starts a login: returns the authorization server's URL. Any earlier tokens are dropped; the registered client is kept. */
  async begin(accountId: string, server: ExternalMcpServer, redirectUrl: string): Promise<string> {
    this.prune();
    const previous = await this.grant(accountId, server.id);
    await this.save(accountId, server.id, { ...(previous.client && previous.redirectUrl === redirectUrl ? { client: previous.client } : {}), redirectUrl });
    const state = randomBytes(24).toString("base64url");
    const pending: Pending = { accountId, server, redirectUrl, expiresAt: this.now() + PENDING_MS };
    this.pending.set(state, pending);
    let target: URL | undefined;
    const provider = await this.provider(accountId, server, redirectUrl, { state, onRedirect: url => { target = url; }, pending });
    const result = await auth(provider, { serverUrl: server.url, fetchFn: this.fetchFn });
    if (result === "AUTHORIZED" || !target) { this.pending.delete(state); return ""; }
    return target.toString();
  }

  /** Finishes a login from the redirect (code + state); the state must belong to this account and be fresh. */
  async complete(accountId: string, code: string, state: string): Promise<ExternalMcpServer> {
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.accountId !== accountId || pending.expiresAt < this.now() || !pending.verifier) {
      throw new Error("Login MCP kedaluwarsa atau tidak dikenal. Mulai lagi dari tombol Hubungkan.");
    }
    const provider = await this.provider(accountId, pending.server, pending.redirectUrl, { pending });
    await auth(provider, { serverUrl: pending.server.url, authorizationCode: code, fetchFn: this.fetchFn });
    return pending.server;
  }

  /** A valid access token, refreshed when it is about to expire or the server rejected `rejected`. Throws McpLoginRequired. */
  async accessToken(accountId: string, server: ExternalMcpServer, rejected?: string): Promise<string> {
    const grant = await this.grant(accountId, server.id);
    if (!grant.tokens) throw new McpLoginRequired(server.id);
    const stale = rejected !== undefined && rejected === grant.tokens.access_token;
    if (!stale && !this.expiring(grant)) return grant.tokens.access_token;
    if (!grant.tokens.refresh_token || !grant.redirectUrl) throw new McpLoginRequired(server.id);
    const provider = await this.provider(accountId, server, grant.redirectUrl, { refreshOnly: true });
    const result = await auth(provider, { serverUrl: server.url, fetchFn: this.fetchFn }).catch(() => "REDIRECT" as const);
    const fresh = (await this.grant(accountId, server.id)).tokens;
    if (result !== "AUTHORIZED" || !fresh || fresh.access_token === rejected) throw new McpLoginRequired(server.id);
    return fresh.access_token;
  }

  async disconnect(accountId: string, serverId: string, serverUrl?: string): Promise<void> {
    const grant = await this.grant(accountId, serverId);
    if (serverUrl && grant.tokens?.access_token) {
      await this.revokeRemote(serverUrl, grant.client, grant.tokens);
    }
    this.cache.delete(grantKey(accountId, serverId));
    await this.store.saveSetting(grantKey(accountId, serverId), "");
  }

  private revokeForm(client: OAuthClientInformationMixed | undefined, tokens: OAuthTokens): string {
    const body = new URLSearchParams({ token: tokens.access_token, token_type_hint: "access_token" });
    if (client?.client_id) body.set("client_id", client.client_id);
    const secret = client && "client_secret" in client ? client.client_secret : undefined;
    if (typeof secret === "string" && secret) body.set("client_secret", secret);
    return body.toString();
  }

  private async revokeRemote(serverUrl: string, client: OAuthClientInformationMixed | undefined, tokens: OAuthTokens): Promise<void> {
    try {
      const info = await discoverOAuthServerInfo(serverUrl, { fetchFn: this.fetchFn });
      const meta = info.authorizationServerMetadata as { revocation_endpoint?: unknown } | undefined;
      const endpoint = typeof meta?.revocation_endpoint === "string" ? meta.revocation_endpoint : "";
      if (!endpoint) return;
      await this.fetchFn(endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: this.revokeForm(client, tokens),
        signal: AbortSignal.timeout(4_000),
      });
    } catch {
      // Best-effort remote revocation; local credentials are still cleared.
    }
  }

  private expiring(grant: Grant): boolean {
    const lifetime = grant.tokens?.expires_in;
    return lifetime !== undefined && grant.obtainedAt !== undefined && grant.obtainedAt + lifetime * 1000 - EARLY_REFRESH_MS <= this.now();
  }

  private async provider(accountId: string, server: ExternalMcpServer, redirectUrl: string, options: {
    readonly state?: string; readonly onRedirect?: (url: URL) => void; readonly pending?: Pending; readonly refreshOnly?: boolean;
  }): Promise<OAuthClientProvider> {
    const own = await this.ownClient(server);
    const metadata: OAuthClientMetadata = { client_name: "Viper Pro", redirect_uris: [redirectUrl], grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"], token_endpoint_auth_method: own?.client_secret ? "client_secret_post" : "none" };
    return {
      get redirectUrl() { return redirectUrl; },
      get clientMetadata() { return metadata; },
      ...(options.state ? { state: () => options.state! } : {}),
      clientInformation: async () => own ?? (await this.grant(accountId, server.id)).client,
      saveClientInformation: async client => { await this.save(accountId, server.id, { ...(await this.grant(accountId, server.id)), client }); },
      tokens: async () => (await this.grant(accountId, server.id)).tokens,
      saveTokens: async tokens => { await this.save(accountId, server.id, { ...(await this.grant(accountId, server.id)), tokens, obtainedAt: this.now() }); },
      redirectToAuthorization: url => {
        if (options.refreshOnly || !options.onRedirect) throw new McpLoginRequired(server.id);
        options.onRedirect(url);
      },
      saveCodeVerifier: verifier => { if (options.pending) options.pending.verifier = verifier; },
      codeVerifier: () => {
        if (!options.pending?.verifier) throw new McpLoginRequired(server.id);
        return options.pending.verifier;
      },
    };
  }

  /** The owner's client id (config) and secret (sealed), for servers that do not support dynamic registration. */
  private async ownClient(server: ExternalMcpServer): Promise<OAuthClientInformationMixed | undefined> {
    if (server.auth.kind !== "oauth" || !server.auth.clientId) return undefined;
    const sealed = await this.store.setting(clientSecretKey(server.id));
    const secret = sealed ? this.box.open(sealed) : undefined;
    return { client_id: server.auth.clientId, ...(secret ? { client_secret: secret } : {}) };
  }

  private async grant(accountId: string, serverId: string): Promise<Grant> {
    const key = grantKey(accountId, serverId);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const sealed = await this.store.setting(key);
    let grant: Grant = {};
    try { if (sealed) grant = JSON.parse(this.box.open(sealed)) as Grant; } catch { grant = {}; }
    this.cache.set(key, grant);
    return grant;
  }

  private async save(accountId: string, serverId: string, grant: Grant): Promise<void> {
    const key = grantKey(accountId, serverId);
    this.cache.set(key, grant);
    await this.store.saveSetting(key, this.box.seal(JSON.stringify(grant)));
  }

  private prune(): void {
    const now = this.now();
    for (const [state, item] of this.pending) if (item.expiresAt < now) this.pending.delete(state);
  }
}
