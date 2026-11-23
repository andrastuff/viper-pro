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

export function setSession(cookies: CookieWriter, token: string, expiresAt: string | null, https: boolean): void {
  const maxAge = expiresAt ? Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)) : 30 * 24 * 3600;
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

/** Same-origin check for requests that change something (CSRF defence in depth on top of SameSite). */
export function sameOrigin(request: { headers: Headers; url: string }): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  try { return new URL(origin).host === host; } catch { return false; }
}
