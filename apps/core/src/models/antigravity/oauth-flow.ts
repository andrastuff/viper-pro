import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
const SCOPES = [
  "email", "profile", "openid",
  "https://www.googleapis.com/auth/cclog",
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/experimentsandconfigs",
].join(" ");
const MAX_URL = 8192;
const random = () => randomBytes(32).toString("base64url");

export interface PendingGoogleOAuth {
  readonly state: string;
  readonly verifier: string;
  readonly redirectUri: string;
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface GoogleOAuthResult {
  readonly refreshToken: string;
  readonly email?: string;
}

function constantEquals(a: string, b: string) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function beginAntigravityAuthorization(clientId: string, clientSecret: string, port: number) {
  if (!clientId || !clientSecret || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Invalid Antigravity OAuth configuration");
  }
  const state = random(), verifier = random();
  const redirectUri = `http://localhost:${port}/oauth-callback`;
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = new URL(AUTH_URL);
  const params = {
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    prompt: "consent select_account",
    state,
    code_challenge_method: "S256",
    code_challenge: challenge,
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return { url: url.href, pending: { state, verifier, redirectUri, clientId, clientSecret } satisfies PendingGoogleOAuth };
}

export async function lookupGoogleEmail(accessToken: string, fetcher: typeof fetch = fetch): Promise<string | undefined> {
  try {
    const res = await fetcher(USERINFO_URL, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { email?: unknown };
    return typeof body.email === "string" && body.email.includes("@") ? body.email : undefined;
  } catch { return undefined; }
}

function validateCallbackQuery(pending: PendingGoogleOAuth, query: URLSearchParams): string {
  if (!constantEquals(query.get("state") ?? "", pending.state)) throw new Error("Invalid OAuth state");
  if (query.has("error")) throw new Error("Google authorization declined");
  const code = query.get("code") ?? "";
  if (!code) throw new Error("Missing authorization code");
  return code;
}

export async function exchangeAntigravityCode(
  pending: PendingGoogleOAuth,
  query: URLSearchParams,
  fetcher: typeof fetch = fetch,
): Promise<GoogleOAuthResult> {
  const code = validateCallbackQuery(pending, query);
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: pending.clientId,
    client_secret: pending.clientSecret,
    code,
    code_verifier: pending.verifier,
    redirect_uri: pending.redirectUri,
  });
  const response = await fetcher(TOKEN_URL, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Google token exchange failed (HTTP ${response.status})`);
  const data = (await response.json()) as { refresh_token?: unknown; access_token?: unknown };
  if (typeof data.refresh_token !== "string" || !data.refresh_token) throw new Error("Refresh token missing");
  const email = typeof data.access_token === "string" ? await lookupGoogleEmail(data.access_token, fetcher) : undefined;
  return { refreshToken: data.refresh_token, ...(email ? { email } : {}) };
}

function send(reply: ServerResponse, status: number, message: string) {
  reply.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" });
  reply.end(message);
}

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
  });
}

function parseCallbackUrl(req: IncomingMessage, pending: PendingGoogleOAuth | undefined, processing: boolean) {
  if (req.method !== "GET" || !req.url || req.url.length > MAX_URL || processing || !pending) {
    return { ok: false as const, status: 400, text: "Invalid request" };
  }
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/oauth-callback") return { ok: false as const, status: 404, text: "Not found" };
  if (!constantEquals(url.searchParams.get("state") ?? "", pending.state)) {
    return { ok: false as const, status: 400, text: "Invalid OAuth state" };
  }
  return { ok: true as const, url };
}

export async function startAntigravityLogin(deps: {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly onConnected: (result: GoogleOAuthResult) => Promise<void>;
  readonly fetcher?: typeof fetch;
}) {
  let state: "waiting" | "connected" | "failed" = "waiting";
  let processing = false;
  let pending: PendingGoogleOAuth | undefined;
  const server = createServer((req, reply) => { void handle(req, reply); });
  const timer = setTimeout(() => { state = "failed"; server.close(); }, 5 * 60_000);
  timer.unref();
  await listen(server);
  const address = server.address();
  if (!address || typeof address === "string") { clearTimeout(timer); server.close(); throw new Error("OAuth listener unavailable"); }
  const auth = beginAntigravityAuthorization(deps.clientId, deps.clientSecret, address.port);
  pending = auth.pending;

  async function handle(req: IncomingMessage, reply: ServerResponse) {
    reply.setHeader("Cache-Control", "no-store");
    const parsed = parseCallbackUrl(req, pending, processing);
    if (!parsed.ok) return send(reply, parsed.status, parsed.text);
    if (parsed.url.searchParams.has("error")) { state = "failed"; clearTimeout(timer); server.close(); return send(reply, 400, "Authorization declined. Return to Viper."); }
    processing = true;
    try {
      const result = await exchangeAntigravityCode(pending!, parsed.url.searchParams, deps.fetcher);
      await deps.onConnected(result);
      state = "connected";
      send(reply, 200, `Antigravity connected${result.email ? ` (${result.email})` : ""}. You may close this window and return to Viper.`);
    } catch { state = "failed"; send(reply, 400, "Authorization could not be completed. Return to Viper and retry."); }
    finally { clearTimeout(timer); server.close(); }
  }

  return { url: auth.url, status: () => state, close: () => { clearTimeout(timer); server.close(); } };
}
