import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { deviceLabel } from "./client.js";
import { fail, issues, publicAccount, type AuthRouteDeps } from "./http.js";
import { clientFromEnv } from "../integrations/google/oauth.js";

export const PUBLIC_SSO_ROUTES = [
  "/api/pro/auth/sso/providers",
  "/api/pro/auth/sso/google/authorize",
  "/api/pro/auth/sso/google/callback",
  "/api/pro/auth/sso/microsoft/authorize",
  "/api/pro/auth/sso/microsoft/callback",
] as const;

type SsoProvider = "google" | "microsoft";
interface SsoClient { readonly clientId: string; readonly clientSecret: string; readonly tenant?: string }
interface PendingSso { readonly provider: SsoProvider; readonly verifier: string; readonly redirectUri: string; readonly next: string; readonly expiresAt: number }

const PENDING_MS = 10 * 60_000;
const authorizeBody = z.object({ origin: z.string().url().max(300), next: z.string().max(300).optional() }).strict();
const callbackBody = z.object({ code: z.string().min(4).max(4000), state: z.string().min(8).max(200) }).strict();

export function microsoftClientFromEnv(env: NodeJS.ProcessEnv = process.env): SsoClient | null {
  const clientId = env.MICROSOFT_OAUTH_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.MICROSOFT_OAUTH_CLIENT_SECRET?.trim() ?? "";
  if (!clientId || !clientSecret) return null;
  const tenant = env.MICROSOFT_OAUTH_TENANT_ID?.trim() || "common";
  return { clientId, clientSecret, tenant };
}

function safeNext(next: string | undefined): string {
  return next && /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) ? next : "/chat";
}

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function buildAuthUrl(provider: SsoProvider, client: SsoClient, redirectUri: string, state: string, verifier: string): string {
  const base = provider === "google"
    ? "https://accounts.google.com/o/oauth2/v2/auth"
    : `https://login.microsoftonline.com/${encodeURIComponent(client.tenant ?? "common")}/oauth2/v2.0/authorize`;
  const scope = provider === "google" ? "openid email profile" : "openid email profile User.Read";
  const url = new URL(base);
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scope);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", pkceChallenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  if (provider === "google") url.searchParams.set("prompt", "select_account");
  return url.toString();
}

async function exchangeSsoToken(provider: SsoProvider, client: SsoClient, code: string, pending: PendingSso, fetcher: typeof fetch): Promise<string> {
  const tokenUrl = provider === "google"
    ? "https://oauth2.googleapis.com/token"
    : `https://login.microsoftonline.com/${encodeURIComponent(client.tenant ?? "common")}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    client_id: client.clientId, client_secret: client.clientSecret, code,
    code_verifier: pending.verifier, grant_type: "authorization_code", redirect_uri: pending.redirectUri,
  });
  const res = await fetcher(tokenUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(15_000) });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
  if (!res.ok || !json.access_token) throw new Error(json.error_description || json.error || "SSO token exchange failed.");
  return json.access_token;
}

async function fetchMicrosoftGraphEmail(accessToken: string, fetcher: typeof fetch): Promise<string | null> {
  const me = await fetcher("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName", {
    headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000),
  });
  if (!me.ok) return null;
  const data = (await me.json().catch(() => ({}))) as { mail?: unknown; userPrincipalName?: unknown };
  const raw = typeof data.mail === "string" && data.mail.includes("@") ? data.mail : data.userPrincipalName;
  return typeof raw === "string" && raw.includes("@") ? raw.trim().toLowerCase() : null;
}

async function fetchSsoEmail(provider: SsoProvider, accessToken: string, fetcher: typeof fetch): Promise<string | null> {
  const url = provider === "google" ? "https://openidconnect.googleapis.com/v1/userinfo" : "https://graph.microsoft.com/oidc/userinfo";
  const res = await fetcher(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000) });
  if (res.ok) {
    const info = (await res.json().catch(() => ({}))) as { email?: unknown; email_verified?: unknown };
    if (provider === "google" && info.email_verified === false) return null;
    if (typeof info.email === "string" && info.email.includes("@")) return info.email.trim().toLowerCase();
  }
  return provider === "microsoft" ? fetchMicrosoftGraphEmail(accessToken, fetcher) : null;
}

export function registerSsoRoutes(app: FastifyInstance, deps: AuthRouteDeps, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  const pending = new Map<string, PendingSso>();
  const resolveClient = async (provider: SsoProvider): Promise<SsoClient | null> => {
    if (provider === "google") return (await deps.google?.client()) ?? clientFromEnv();
    return microsoftClientFromEnv();
  };

  app.get("/api/pro/auth/sso/providers", async () => ({
    google: Boolean(await resolveClient("google")),
    microsoft: Boolean(microsoftClientFromEnv()),
  }));

  for (const provider of ["google", "microsoft"] as const) {
    app.post(`/api/pro/auth/sso/${provider}/authorize`, async (request, reply) => {
      return handleAuthorize(provider, request, reply, deps, resolveClient, pending, now);
    });
    app.post(`/api/pro/auth/sso/${provider}/callback`, async (request, reply) => {
      return handleCallback(provider, request, reply, deps, resolveClient, pending, fetcher, now);
    });
  }
}

async function handleAuthorize(
  provider: SsoProvider, request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps,
  resolveClient: (p: SsoProvider) => Promise<SsoClient | null>, pending: Map<string, PendingSso>, now: () => number,
) {
  if (!(await deps.store.owner())) return fail(reply, 409, "SETUP_REQUIRED", "Viper Pro is not set up yet.");
  const body = authorizeBody.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
  const client = await resolveClient(provider);
  if (!client) return fail(reply, 400, "SSO_NOT_CONFIGURED", `Workspace ${provider === "google" ? "Google" : "Microsoft"} is not configured on this server.`);
  for (const [k, v] of pending) if (v.expiresAt < now()) pending.delete(k);
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const redirectUri = `${new URL(body.data.origin).origin}/api/auth/sso/${provider}/callback`;
  pending.set(state, { provider, verifier, redirectUri, next: safeNext(body.data.next), expiresAt: now() + PENDING_MS });
  return { authUrl: buildAuthUrl(provider, client, redirectUri, state, verifier) };
}

async function resolveSsoEmail(
  provider: SsoProvider, client: SsoClient, code: string, entry: PendingSso, fetcher: typeof fetch,
): Promise<{ readonly ok: true; readonly email: string } | { readonly ok: false; readonly code: string; readonly message: string }> {
  try {
    const accessToken = await exchangeSsoToken(provider, client, code, entry, fetcher);
    const email = await fetchSsoEmail(provider, accessToken, fetcher);
    return email ? { ok: true, email } : { ok: false, code: "SSO_EMAIL_MISSING", message: "Could not verify your email address from the provider." };
  } catch (err) {
    return { ok: false, code: "SSO_FAILED", message: err instanceof Error ? err.message : "SSO sign-in failed." };
  }
}

async function handleCallback(
  provider: SsoProvider, request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps,
  resolveClient: (p: SsoProvider) => Promise<SsoClient | null>, pending: Map<string, PendingSso>, fetcher: typeof fetch, now: () => number,
) {
  if (!(await deps.store.owner())) return fail(reply, 409, "SETUP_REQUIRED", "Viper Pro is not set up yet.");
  const body = callbackBody.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
  const entry = pending.get(body.data.state);
  pending.delete(body.data.state);
  if (!entry || entry.provider !== provider || entry.expiresAt < now()) {
    return fail(reply, 400, "SSO_STATE_INVALID", "Sign-in expired or invalid. Please try again.");
  }
  const client = await resolveClient(provider);
  if (!client) return fail(reply, 400, "SSO_NOT_CONFIGURED", "SSO client is no longer configured.");
  const resolved = await resolveSsoEmail(provider, client, body.data.code, entry, fetcher);
  if (!resolved.ok) return fail(reply, 401, resolved.code, resolved.message);
  const account = await deps.store.byEmail(resolved.email);
  if (!account) return fail(reply, 401, "INVALID_LOGIN", `No Viper Pro account matches ${resolved.email}.`);
  const session = await deps.store.issue(account.id, "session", deviceLabel(request));
  return { token: session.token, expiresAt: session.expiresAt, account: publicAccount(account), next: entry.next };
}
