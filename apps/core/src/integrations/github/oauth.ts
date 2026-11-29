import { createHash, randomBytes } from "node:crypto";

/**
 * "Sign in with GitHub" for Settings → Plugins. The server's GitHub OAuth App comes from the environment
 * (GITHUB_OAUTH_CLIENT_ID + GITHUB_OAUTH_CLIENT_SECRET); users only see GitHub's own login and consent page.
 * Authorization code flow with PKCE (S256) and a one-time `state` that expires after 10 minutes.
 */
export interface GitHubOAuthClient { readonly clientId: string; readonly clientSecret: string }

export class GitHubOAuthError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "GitHubOAuthError"; }
}

const AUTH_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
/** repo covers private repos, pull requests, issues and Actions status; read:user shows who is connected. */
export const GITHUB_SCOPES = ["repo", "read:user"] as const;
const PENDING_MS = 10 * 60_000;
type Fetch = typeof fetch;

export function githubClientFromEnv(env: NodeJS.ProcessEnv = process.env): GitHubOAuthClient | null {
  const clientId = (env.GITHUB_OAUTH_CLIENT_ID ?? "").trim(), clientSecret = (env.GITHUB_OAUTH_CLIENT_SECRET ?? "").trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

const newToken = (bytes: number) => randomBytes(bytes).toString("base64url");

interface Pending { readonly verifier: string; readonly redirectUri: string; readonly expiresAt: number }

export class GitHubOAuth {
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly env: NodeJS.ProcessEnv = process.env, private readonly fetcher: Fetch = fetch, private readonly now: () => number = Date.now) {}

  available(): boolean { return githubClientFromEnv(this.env) !== null; }

  /** The GitHub login/consent URL; the browser comes back to `redirectUri` with ?code&state. */
  begin(redirectUri: string): string {
    const client = githubClientFromEnv(this.env);
    if (!client) throw new GitHubOAuthError("GITHUB_OAUTH_NOT_CONFIGURED", "GitHub sign-in is not set up on this server (GITHUB_OAUTH_CLIENT_ID / GITHUB_OAUTH_CLIENT_SECRET).");
    for (const [state, item] of this.pending) if (item.expiresAt < this.now()) this.pending.delete(state);
    const state = newToken(24), verifier = newToken(48);
    this.pending.set(state, { verifier, redirectUri, expiresAt: this.now() + PENDING_MS });
    const url = new URL(AUTH_URL);
    for (const [key, value] of Object.entries({
      client_id: client.clientId, redirect_uri: redirectUri, scope: GITHUB_SCOPES.join(" "), state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    })) url.searchParams.set(key, value);
    return url.toString();
  }

  /** Exchanges the code for an access token. The state works once. */
  async complete(code: string, state: string): Promise<string> {
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.expiresAt < this.now()) throw new GitHubOAuthError("GITHUB_STATE_INVALID", "This sign-in expired or was started elsewhere. Start connecting again.");
    const client = githubClientFromEnv(this.env);
    if (!client) throw new GitHubOAuthError("GITHUB_OAUTH_NOT_CONFIGURED", "GitHub sign-in is no longer set up on this server.");
    const response = await this.fetcher(TOKEN_URL, { method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Viper-Pro/1.0" },
      body: new URLSearchParams({ client_id: client.clientId, client_secret: client.clientSecret, code, redirect_uri: pending.redirectUri, code_verifier: pending.verifier }) });
    const json = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
    if (!response.ok || json.error || !json.access_token) {
      throw new GitHubOAuthError("GITHUB_TOKEN_FAILED", `GitHub refused the sign-in: ${json.error_description ?? json.error ?? `HTTP ${response.status}`}`);
    }
    return json.access_token;
  }
}
