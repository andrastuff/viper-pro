import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
const scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const random = () => randomBytes(32).toString("base64url");

export interface PendingAuthorization {
  readonly state: string; readonly nonce: string; readonly verifier: string; readonly redirectUri: string;
  readonly clientId: string; readonly hostId: string;
}

export function beginAuthorization(hostId: string, port: number, clientId = "dynamic_agent_client") {
  if (!/^urn:uuid:[0-9a-f-]{36}$/i.test(hostId) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid ChatGPT host or port");
  const state = random(), nonce = random(), verifier = random();
  const redirectUri = `http://127.0.0.1:${port}/auth/callback`;
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = new URL(`${issuer}/api/accounts/authorize`);
  const params = { client_id: clientId, ext_agent_host_id: hostId, response_type: "code", redirect_uri: redirectUri,
    scope: scopes, resource, state, nonce, code_challenge_method: "S256", code_challenge: challenge };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  if (clientId === "dynamic_agent_client") url.searchParams.set("agent_name_hint", "Viper Pro");
  return { url: url.href, pending: { state, nonce, verifier, redirectUri, clientId, hostId } satisfies PendingAuthorization };
}

function constantEquals(a: string, b: string) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function validState(pending: PendingAuthorization, query: URLSearchParams) {
  return constantEquals(query.get("state") ?? "", pending.state);
}

export function validateCallback(pending: PendingAuthorization, query: URLSearchParams) {
  if (!validState(pending, query)) throw new Error("Invalid OAuth state");
  if (query.has("error")) throw new Error("ChatGPT authorization declined");
  const code = query.get("code") ?? "", returned = query.get("client_id");
  const clientId = pending.clientId === "dynamic_agent_client" ? returned : pending.clientId;
  if (!code || !validClientId(clientId, returned)) throw new Error("Invalid OAuth callback");
  return { code, clientId };
}

function validClientId(clientId: string | null, returned: string | null): clientId is string {
  return Boolean(clientId && clientId !== "dynamic_agent_client" && (!returned || returned === clientId));
}

export async function exchangeAuthorization(pending: PendingAuthorization, query: URLSearchParams, fetcher: typeof fetch = fetch,
  keys: JWTVerifyGetKey = jwks) {
  const { code, clientId } = validateCallback(pending, query);
  const body = new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code,
    code_verifier: pending.verifier, redirect_uri: pending.redirectUri, resource });
  const response = await fetcher(`${issuer}/api/accounts/oauth/token`, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`ChatGPT token exchange failed (HTTP ${response.status})`);
  const data: unknown = await response.json();
  const token = validateTokenResponse(data);
  const verified = await jwtVerify(token.idToken, keys, { issuer, audience: clientId, algorithms: ["RS256"], requiredClaims: ["sub", "iss", "aud", "exp", "nonce"] });
  if (verified.payload.nonce !== pending.nonce || !verified.payload.sub) throw new Error("ChatGPT identity validation failed");
  const email = typeof verified.payload.email === "string" ? verified.payload.email : undefined;
  return { ...token, clientId, subject: verified.payload.sub, hostId: pending.hostId, ...(email ? { email } : {}) };
}

function validateTokenResponse(value: unknown) {
  if (!value || typeof value !== "object") throw new Error("Invalid token response");
  const data = value as Record<string, unknown>;
  const { access_token: accessToken, refresh_token: refreshToken, id_token: idToken, token_type: tokenType, expires_in: expiresIn, scope } = data;
  if (!isText(accessToken) || !isText(refreshToken) || !isText(idToken) || tokenType !== "Bearer" ||
    typeof expiresIn !== "number" || expiresIn <= 0 || !hasPermission(scope)) throw new Error("ChatGPT plan permission unavailable");
  return { accessToken, refreshToken, idToken, expiresIn, scope };
}

function isText(value: unknown): value is string { return typeof value === "string" && value.length > 0; }
function hasPermission(value: unknown): value is string { return typeof value === "string" && value.split(/\s+/).includes("chatgpt.tokens.use.direct"); }
