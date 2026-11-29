import { NextResponse } from "next/server";
import { standaloneAuth } from "./session";
import { remoteVisitor, sameOrigin, sessionToken } from "./session-cookie";

/**
 * Guard for the /api/workspace/* routes that read or change files and run commands on the machine hosting Viper.
 * - A request that changes something must come from this origin (CSRF defence on top of SameSite).
 * - With Viper Pro accounts (STANDALONE_AUTH=true) the session is checked against core, not just for being present.
 * - Without accounts (launchpad SSO) there is nothing to verify here, so only this computer may call them.
 */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const CACHE_MS = 30_000, CACHE_MAX = 200;
const verified = new Map<string, number>();

const coreUrl = () => (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");
const deny = (status: number, code: string, message: string) => NextResponse.json({ ok: false, error: message, code }, { status, headers: { "Cache-Control": "no-store" } });

function cookieReader(header: string | null) {
  const jar = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0) jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return { get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined) };
}

/** An API token (`vpt_…`) in the Authorization header, else the session cookie. */
function tokenOf(request: Request): string | undefined {
  const bearer = /^Bearer\s+(vpt_\S+)$/i.exec(request.headers.get("authorization") ?? "");
  return bearer?.[1] ?? sessionToken(cookieReader(request.headers.get("cookie")));
}

/** true / false, or undefined when core cannot be reached (then nobody is let in). */
async function coreAccepts(token: string, fetcher: typeof fetch): Promise<boolean | undefined> {
  const until = verified.get(token);
  if (until !== undefined && until > Date.now()) return true;
  try {
    const response = await fetcher(`${coreUrl()}/api/pro/auth/me`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5_000), cache: "no-store" });
    if (response.status === 401 || response.status === 403) { verified.delete(token); return false; }
    if (!response.ok) return undefined;
    if (verified.size >= CACHE_MAX) verified.clear();
    verified.set(token, Date.now() + CACHE_MS);
    return true;
  } catch {
    return undefined;
  }
}

/** The session part: same-origin for writes, then a session that core confirms (401 / 503 otherwise). */
async function requireVerifiedSession(request: Request, fetcher: typeof fetch): Promise<NextResponse | null> {
  if (!SAFE_METHODS.has(request.method) && !sameOrigin(request)) return deny(403, "FORBIDDEN_ORIGIN", "Cross-site request refused");
  const token = tokenOf(request);
  if (!token) return deny(401, "AUTHENTICATION_REQUIRED", "Sign in to use this feature.");
  const accepted = await coreAccepts(token, fetcher);
  if (accepted === undefined) return deny(503, "CORE_UNAVAILABLE", "Viper Pro core is not reachable.");
  return accepted ? null : deny(401, "AUTHENTICATION_REQUIRED", "Sign in again.");
}

/** null when the caller may continue; otherwise the response to send (403 foreign origin or remote visitor, 401 not signed in, 503 core down). */
export async function requireWorkspaceAccess(request: Request, fetcher: typeof fetch = fetch): Promise<NextResponse | null> {
  if (standaloneAuth()) return requireVerifiedSession(request, fetcher);
  if (!SAFE_METHODS.has(request.method) && !sameOrigin(request)) return deny(403, "FORBIDDEN_ORIGIN", "Cross-site request refused");
  return remoteVisitor(request.headers) ? deny(403, "LOCAL_ONLY", "This feature is only available on the computer running Viper.") : null;
}

/**
 * For routes that hosted (launchpad) deployments also serve to remote visitors, such as attachments and document previews:
 * with Viper Pro accounts the session must be real (not just a cookie that exists); otherwise behaviour is unchanged.
 */
export async function requireAccountSession(request: Request, fetcher: typeof fetch = fetch): Promise<NextResponse | null> {
  return standaloneAuth() ? requireVerifiedSession(request, fetcher) : null;
}

/** Test hook: forget remembered sessions. */
export function resetSessionCache(): void { verified.clear(); }
