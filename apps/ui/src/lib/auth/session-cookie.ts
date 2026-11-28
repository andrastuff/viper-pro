/**
 * Viper Pro browser session (STANDALONE_AUTH=true), safe when the UI is hosted on a public domain:
 * - The session token lives only in an HttpOnly cookie set by the Next server (/api/auth/*). Page scripts, including
 *   an injected one, cannot read it. On https it is `__Host-viper_session` (Secure, host-only, path /); on plain http
 *   (localhost development) `viper_session`.
 * - SameSite=Lax: not sent on cross-site requests, so another site cannot use it; the proxy additionally checks Origin.
 * - proxy.ts turns the cookie into `Authorization: Bearer …` for /viper-api/* (core only understands bearers).
 * - `viper_signed_in=1` is a readable marker without any secret, for UI state ("show chat or sign-in").
 */
export const SESSION_COOKIE_SECURE = "__Host-viper_session";
export const SESSION_COOKIE_PLAIN = "viper_session";
export const SESSION_COOKIES = [SESSION_COOKIE_SECURE, SESSION_COOKIE_PLAIN] as const;
export const SIGNED_IN_MARKER = "viper_signed_in";
/** What page scripts get instead of the token; the proxy replaces it with the real session. */
export const BROWSER_SESSION = "session";

interface CookieWriter { set(name: string, value: string, options: Record<string, unknown>): unknown }
interface CookieReader { get(name: string): { value: string } | undefined }

/** https directly or behind a TLS-terminating reverse proxy (X-Forwarded-Proto). */
export function isHttps(request: { headers: Headers; nextUrl?: { protocol: string }; url: string }): boolean {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwarded) return forwarded === "https";
  return (request.nextUrl?.protocol ?? new URL(request.url).protocol) === "https:";
}

export function sessionToken(cookies: CookieReader): string | undefined {
  for (const name of SESSION_COOKIES) { const value = cookies.get(name)?.value; if (value) return value; }
  return undefined;
}

/** Fallback lifetime when core sends no usable expiry (the session itself is still valid server-side). */
export const DEFAULT_SESSION_SECONDS = 30 * 24 * 3600;

/**
 * Cookie lifetime in seconds. An unparsable or already-past expiry used to become Math.max(0, NaN or negative) — that
 * serialises as `Max-Age=NaN` or drops the cookie immediately, so a successful sign-in left the browser without a session
 * and the route guard bounced /chat -> /login -> /chat forever. Core is the authority on the token; keep the cookie for
 * the default lifetime and let a real 401 clear it.
 */
export function sessionMaxAge(expiresAt: string | null | undefined, now: number = Date.now()): number {
  if (!expiresAt) return DEFAULT_SESSION_SECONDS;
  const at = Date.parse(expiresAt);
  if (!Number.isFinite(at)) return DEFAULT_SESSION_SECONDS;
  const seconds = Math.floor((at - now) / 1000);
  return seconds > 0 ? seconds : DEFAULT_SESSION_SECONDS;
}

export function setSession(cookies: CookieWriter, token: string, expiresAt: string | null, https: boolean): void {
  const maxAge = sessionMaxAge(expiresAt);
  cookies.set(https ? SESSION_COOKIE_SECURE : SESSION_COOKIE_PLAIN, token, { httpOnly: true, secure: https, sameSite: "lax", path: "/", maxAge });
  cookies.set(SIGNED_IN_MARKER, "1", { httpOnly: false, secure: https, sameSite: "lax", path: "/", maxAge });
}

export function clearSession(cookies: CookieWriter, https: boolean): void {
  for (const name of SESSION_COOKIES) {
    // __Host- cookies can only be set (and therefore cleared) with Secure.
    if (name === SESSION_COOKIE_SECURE && !https) continue;
    cookies.set(name, "", { httpOnly: true, secure: name === SESSION_COOKIE_SECURE, sameSite: "lax", path: "/", maxAge: 0 });
  }
  cookies.set(SIGNED_IN_MARKER, "", { path: "/", maxAge: 0 });
  cookies.set("APP_TOKEN", "", { path: "/", maxAge: 0 }); // pre-HttpOnly versions kept the session here
}

const LOCAL = /^(localhost|127(?:\.\d{1,3}){3}|::1|::ffff:127(?:\.\d{1,3}){3})$/i;

/** Addresses in X-Forwarded-For (+ X-Real-IP). Next itself adds 127.0.0.1 for a direct local request. */
function forwardedChain(headers: Headers): string[] {
  const chain = (headers.get("x-forwarded-for") ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  const real = headers.get("x-real-ip")?.trim();
  return real ? [...chain, real] : chain;
}

function hostname(headers: Headers): string {
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "";
  try { return new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, ""); } catch { return host; }
}

/**
 * The visitor came through a domain or a reverse proxy, not a browser on this machine: then the first-run setup must
 * ask for the terminal code even though UI and core listen on loopback. Any non-loopback address in the chain counts
 * (nginx appends the real client, so a forged "127.0.0.1" at the start does not help), as does a non-local Host.
 */
export function remoteVisitor(headers: Headers): boolean {
  return !LOCAL.test(hostname(headers)) || forwardedChain(headers).some((address) => !LOCAL.test(address));
}

/** The address the nearest proxy saw (last X-Forwarded-For entry), for core's per-address login limit. */
export function visitorAddress(headers: Headers): string | undefined {
  return forwardedChain(headers).at(-1)?.slice(0, 45);
}

/** Same-origin check for requests that change something (CSRF defence in depth on top of SameSite). */
export function sameOrigin(request: { headers: Headers; url: string }): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  try { return new URL(origin).host === host; } catch { return false; }
}
