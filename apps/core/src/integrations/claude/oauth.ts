import crypto from "node:crypto";
import type { ClaudeCredentialsData } from "./credentials.js";

const OAUTH_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const OAUTH_REDIRECT_URI = "https://console.anthropic.com/oauth/code/callback";
const OAUTH_SCOPES = "org:create_api_key user:profile user:inference";
const TOKEN_ENDPOINTS = [
  "https://platform.claude.com/v1/oauth/token",
  "https://console.anthropic.com/v1/oauth/token",
];
const TOKEN_USER_AGENT = "axios/1.7.9";
const pkceStore = new Map<string, { readonly verifier: string; readonly expiresAt: number }>();
/**
 * The status endpoint creates a login URL on every poll, so pending logins are capped: the oldest are dropped first
 * (Map keeps insertion order). A user completes the newest URL, which is never evicted.
 */
const MAX_PENDING_LOGINS = 100;

/** How many login URLs are waiting for their code (diagnostics and tests). */
export function pendingClaudeLogins(): number {
  return pkceStore.size;
}

export function generateClaudeAuthUrl(): string {
  for (const [state, entry] of pkceStore) {
    if (entry.expiresAt <= Date.now()) pkceStore.delete(state);
  }
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const state = crypto.randomBytes(32).toString("base64url");
  pkceStore.set(state, { verifier, expiresAt: Date.now() + 600_000 });
  for (const oldest of pkceStore.keys()) {
    if (pkceStore.size <= MAX_PENDING_LOGINS) break;
    pkceStore.delete(oldest);
  }

  const params = new URLSearchParams({
    code: "true",
    client_id: OAUTH_CLIENT_ID,
    response_type: "code",
    redirect_uri: OAUTH_REDIRECT_URI,
    scope: OAUTH_SCOPES,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  return `https://claude.ai/oauth/authorize?${params.toString()}`;
}

async function requestToken(payload: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  for (const endpoint of TOKEN_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": TOKEN_USER_AGENT },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) return (await res.json()) as Record<string, unknown>;
    } catch {
      // Continue to next endpoint
    }
  }
  return null;
}

function isDirectToken(str: string): boolean {
  return str.startsWith("sk-ant-") || str.startsWith("ey") || str.startsWith("cc-");
}

function parseCodeParts(raw: string) {
  const parts = raw.split("#");
  return { code: parts[0] || "", state: parts[1] || "" };
}

function normalizeTokenResult(data: Record<string, unknown> | null): ClaudeCredentialsData | null {
  if (!data || typeof data.access_token !== "string" || !data.access_token) return null;
  const refreshToken = typeof data.refresh_token === "string" ? data.refresh_token : undefined;
  const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
  return {
    accessToken: data.access_token,
    refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
    source: "manual",
    subscriptionType: "pro",
  };
}

export async function exchangeClaudeAuthCode(rawInput: string): Promise<ClaudeCredentialsData | null> {
  const trimmed = rawInput.trim();
  if (isDirectToken(trimmed)) {
    return { accessToken: trimmed, source: "manual", subscriptionType: "pro" };
  }
  const { code, state } = parseCodeParts(trimmed);
  const stored = pkceStore.get(state);
  if (!code || !stored || stored.expiresAt <= Date.now()) {
    pkceStore.delete(state);
    return null;
  }
  pkceStore.delete(state);
  const payload: Record<string, unknown> = {
    grant_type: "authorization_code",
    client_id: OAUTH_CLIENT_ID,
    code,
    state,
    redirect_uri: OAUTH_REDIRECT_URI,
    code_verifier: stored.verifier,
  };
  return normalizeTokenResult(await requestToken(payload));
}

export async function refreshClaudeToken(refreshToken: string): Promise<ClaudeCredentialsData | null> {
  if (!refreshToken) return null;
  return normalizeTokenResult(await requestToken({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: OAUTH_CLIENT_ID,
  }));
}
