import { createHash, randomBytes } from "node:crypto";

/**
 * Google OAuth for Viper Pro with the owner's own OAuth client (bring your own, like
 * google_workspace_mcp): no shared Viper client, no relay; tokens go only between this server and Google.
 */
export const GOOGLE_SERVICES = ["gmail", "calendar", "contacts", "drive", "sheets", "docs"] as const;
export type GoogleService = (typeof GOOGLE_SERVICES)[number];

export const SERVICE_SCOPES: Readonly<Record<GoogleService, readonly string[]>> = {
  gmail: ["https://www.googleapis.com/auth/gmail.modify"],          // read, label, draft, send (no permanent delete)
  calendar: ["https://www.googleapis.com/auth/calendar.events"],
  contacts: ["https://www.googleapis.com/auth/contacts.readonly"],
  drive: ["https://www.googleapis.com/auth/drive"],
  sheets: ["https://www.googleapis.com/auth/spreadsheets"],
  docs: ["https://www.googleapis.com/auth/documents"],
};
const IDENTITY_SCOPES = ["openid", "email"];
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

/** "desktop" = Google's "Desktop app" type (loopback redirects need no registration); "web" = registered redirect URIs. */
export interface GoogleClient { readonly clientId: string; readonly clientSecret: string; readonly type: "desktop" | "web" }
export class GoogleOAuthError extends Error { constructor(readonly code: string, message: string) { super(message); } }

const CLIENT_ID = /^[\w.-]{10,200}\.apps\.googleusercontent\.com$/;

/**
 * A client shared by every account of this server, set by the admin in the environment (GOOGLE_OAUTH_CLIENT_ID +
 * GOOGLE_OAUTH_CLIENT_SECRET, optional GOOGLE_OAUTH_CLIENT_TYPE=web|desktop, default web). Users then only see Google's
 * consent screen. Null when unset; an invalid value is reported instead of silently ignored.
 */
const envText = (env: NodeJS.ProcessEnv, key: string) => (env[key] ?? "").trim();

export function clientFromEnv(env: NodeJS.ProcessEnv = process.env): GoogleClient | null {
  const clientId = envText(env, "GOOGLE_OAUTH_CLIENT_ID"), clientSecret = envText(env, "GOOGLE_OAUTH_CLIENT_SECRET");
  if (!clientId && !clientSecret) return null;
  const type = envText(env, "GOOGLE_OAUTH_CLIENT_TYPE").toLowerCase() === "desktop" ? "desktop" : "web";
  try { return checked({ clientId, clientSecret, type }); }
  catch (error) {
    console.error(JSON.stringify({ event: "viper_pro_google_env_client_invalid", reason: error instanceof Error ? error.message : String(error) }));
    return null;
  }
}

/** From the JSON downloaded in Google Cloud Console ({"installed": …} or {"web": …}) or pasted ID + secret. */
export type ClientInput = { readonly json: string } | { readonly clientId: string; readonly clientSecret: string; readonly type?: "desktop" | "web" | undefined };

export function parseClient(input: ClientInput): GoogleClient {
  if ("json" in input) return fromJson(input.json);
  return checked({ clientId: input.clientId.trim(), clientSecret: input.clientSecret.trim(), type: input.type ?? "desktop" });
}

function fromJson(text: string): GoogleClient {
  let parsed: Record<string, { client_id?: unknown; client_secret?: unknown } | undefined>;
  try { parsed = JSON.parse(text) as typeof parsed; } catch { throw new GoogleOAuthError("INVALID_CLIENT", "The file is not valid JSON."); }
  const type = parsed.installed ? "desktop" : "web";
  const body = parsed.installed ?? parsed.web;
  if (!body) throw new GoogleOAuthError("INVALID_CLIENT", "Expected the OAuth client JSON from Google Cloud Console (\"installed\" or \"web\").");
  return checked({ clientId: String(body.client_id ?? ""), clientSecret: String(body.client_secret ?? ""), type });
}

function checked(client: GoogleClient): GoogleClient {
  if (!CLIENT_ID.test(client.clientId)) throw new GoogleOAuthError("INVALID_CLIENT", "The client ID must end with .apps.googleusercontent.com.");
  if (client.clientSecret.length < 10 || client.clientSecret.length > 200) throw new GoogleOAuthError("INVALID_CLIENT", "The client secret is missing.");
  return client;
}

export function scopesFor(services: readonly GoogleService[]): string[] {
  return [...new Set([...IDENTITY_SCOPES, ...services.flatMap((service) => SERVICE_SCOPES[service])])];
}

/** Services fully covered by the granted scopes (Google lets the user untick scopes on the consent screen). */
export function servicesIn(granted: readonly string[]): GoogleService[] {
  return GOOGLE_SERVICES.filter((service) => SERVICE_SCOPES[service].every((scope) => granted.includes(scope)));
}

export interface PendingAuthorization { readonly verifier: string; readonly redirectUri: string; readonly services: readonly GoogleService[] }

/** Authorization URL with PKCE (S256); offline access + consent so Google returns a refresh token. */
export function authorizationUrl(client: GoogleClient, redirectUri: string, services: readonly GoogleService[], state: string, verifier: string): string {
  const url = new URL(AUTH_URL);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  for (const [key, value] of Object.entries({
    client_id: client.clientId, redirect_uri: redirectUri, response_type: "code", scope: scopesFor(services).join(" "),
    state, code_challenge: challenge, code_challenge_method: "S256", access_type: "offline", prompt: "select_account consent",
    include_granted_scopes: "true",
  })) url.searchParams.set(key, value);
  return url.toString();
}

export const newVerifier = () => randomBytes(48).toString("base64url");
export const newState = () => randomBytes(24).toString("base64url");

type Fetch = typeof fetch;
interface TokenResponse { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string }

async function tokenRequest(body: Record<string, string>, fetcher: Fetch): Promise<TokenResponse> {
  const response = await fetcher(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body), signal: AbortSignal.timeout(15_000) });
  const json = (await response.json().catch(() => ({}))) as TokenResponse;
  if (!response.ok || json.error) {
    const code = json.error === "invalid_grant" ? "GOOGLE_GRANT_INVALID" : json.error === "invalid_client" ? "GOOGLE_CLIENT_REJECTED" : "GOOGLE_TOKEN_FAILED";
    throw new GoogleOAuthError(code, `Google refused the request: ${json.error_description ?? json.error ?? `HTTP ${response.status}`}`);
  }
  return json;
}

export interface Grant { readonly refreshToken: string; readonly accessToken: string; readonly expiresAt: number; readonly scopes: string[]; readonly email: string | null }

/** Exchanges the authorization code; reads the account email (openid) so the UI can show who is connected. */
export async function exchangeCode(client: GoogleClient, code: string, pending: PendingAuthorization, fetcher: Fetch = fetch, now = Date.now): Promise<Grant> {
  const token = await tokenRequest({ client_id: client.clientId, client_secret: client.clientSecret, code, code_verifier: pending.verifier,
    grant_type: "authorization_code", redirect_uri: pending.redirectUri }, fetcher);
  if (!token.refresh_token || !token.access_token) {
    throw new GoogleOAuthError("GOOGLE_NO_REFRESH_TOKEN", "Google returned no refresh token. Remove Viper's access in your Google account settings and connect again.");
  }
  return { refreshToken: token.refresh_token, accessToken: token.access_token, expiresAt: now() + (token.expires_in ?? 3600) * 1000,
    scopes: (token.scope ?? "").split(/\s+/).filter(Boolean), email: await accountEmail(token.access_token, fetcher) };
}

async function accountEmail(accessToken: string, fetcher: Fetch): Promise<string | null> {
  try {
    const response = await fetcher(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000) });
    const json = (await response.json()) as { email?: unknown };
    return response.ok && typeof json.email === "string" ? json.email : null;
  } catch { return null; }
}

export async function refreshAccess(client: GoogleClient, refreshToken: string, fetcher: Fetch = fetch, now = Date.now) {
  const token = await tokenRequest({ client_id: client.clientId, client_secret: client.clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }, fetcher);
  if (!token.access_token) throw new GoogleOAuthError("GOOGLE_TOKEN_FAILED", "Google returned no access token.");
  return { accessToken: token.access_token, expiresAt: now() + (token.expires_in ?? 3600) * 1000, rotatedRefreshToken: token.refresh_token };
}

/** Best effort: the local copy is removed either way. */
export async function revoke(refreshToken: string, fetcher: Fetch = fetch): Promise<void> {
  await fetcher(REVOKE_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: refreshToken }), signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
}

/**
 * The code/state Google appended to the redirect, from a full URL pasted by the user (hosted Viper with a Desktop
 * client: the browser cannot reach the loopback redirect, so the user copies the address bar).
 */
export function codeFromRedirect(redirected: string): { code: string; state: string } | { error: string } {
  let url: URL;
  try { url = new URL(redirected.trim()); } catch { return { error: "Paste the full address from the browser's address bar." }; }
  const error = url.searchParams.get("error");
  if (error) return { error: error === "access_denied" ? "Access was not granted on Google's consent screen." : `Google returned: ${error}` };
  const code = url.searchParams.get("code"); const state = url.searchParams.get("state");
  return code && state ? { code, state } : { error: "That address has no code; copy it after approving on Google's page." };
}
