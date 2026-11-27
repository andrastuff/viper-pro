import { NextResponse, type NextRequest } from "next/server";
import { guardChatRequest } from "@/lib/auth/guard";
import { launchpadConfig, standaloneAuth } from "@/lib/auth/session";
import { remoteVisitor, sameOrigin, sessionToken } from "@/lib/auth/session-cookie";
import { SETUP_REDIRECT_COOKIE, setupBounceRecent, setupNeeded } from "@/lib/auth/setup-check";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Sign-in and setup only through /api/auth/* (which sets the HttpOnly cookie and tells core who the visitor is). */
const CREDENTIAL_ROUTES = new Set(["/viper-api/api/pro/setup", "/viper-api/api/pro/auth/login"]);

/** Next.js 16 Proxy (formerly middleware): sign-in guard for app pages, session injection for API calls. */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path.startsWith("/viper-api/") || path === "/api/me") return standaloneAuth() ? withSession(request, path) : NextResponse.next();
  // Viper Pro first run: nothing else is usable before the owner exists, even with an old token cookie.
  if (standaloneAuth() && (await setupNeeded())) return setupRedirect(request);
  const decision = guardChatRequest(
    { url: request.url, hasCookie: (name) => Boolean(request.cookies.get(name)?.value) },
    launchpadConfig(),
  );
  return decision.kind === "redirect" ? NextResponse.redirect(decision.location) : NextResponse.next();
}

/**
 * Send a visitor to /setup, but only once per window: /setup asks core the same question from the browser, and when the
 * two answers disagree (restart or a second core in between) an unconditional redirect loops forever. The second time
 * the page is served, so it shows its own state instead of reloading the browser indefinitely.
 */
function setupRedirect(request: NextRequest) {
  const bouncedAt = request.cookies.get(SETUP_REDIRECT_COOKIE)?.value;
  if (setupBounceRecent(bouncedAt)) return NextResponse.next();
  const response = NextResponse.redirect(new URL("/setup", request.url));
  response.cookies.set(SETUP_REDIRECT_COOKIE, String(Date.now()), {
    path: "/", httpOnly: true, sameSite: "lax", maxAge: 60, secure: request.nextUrl.protocol === "https:",
  });
  return response;
}

/**
 * Standalone (Viper Pro): page scripts never hold the session token (HttpOnly cookie, see session-cookie.ts), so the
 * Authorization header they send is replaced by the cookie's token here. A real API token (`vpt_…`, scripts and agents
 * calling through the UI origin) passes unchanged. Requests that change something must come from this origin
 * (CSRF defence on top of SameSite=Lax).
 */
function withSession(request: NextRequest, path: string) {
  if (CREDENTIAL_ROUTES.has(path)) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Use /api/auth" } }, { status: 404 });
  const headers = new Headers(request.headers);
  // Only this server says who the visitor is; never a value the browser sent.
  headers.delete("x-viper-client-ip"); headers.delete("x-viper-remote");
  if (remoteVisitor(request.headers)) headers.set("x-viper-remote", "1");
  if (/^Bearer\s+vpt_/i.test(headers.get("authorization") ?? "")) return NextResponse.next({ request: { headers } });
  headers.delete("authorization");
  const token = sessionToken(request.cookies);
  if (token) {
    if (!SAFE_METHODS.has(request.method) && !sameOrigin(request)) {
      return NextResponse.json({ error: { code: "FORBIDDEN_ORIGIN", message: "Cross-site request refused" } }, { status: 403 });
    }
    headers.set("authorization", `Bearer ${token}`);
  }
  if (path.startsWith("/viper-api/")) headers.delete("cookie"); // core authenticates by bearer only
  return NextResponse.next({ request: { headers } });
}

// /embed is not guarded here: inside an iframe it must not navigate to the launchpad (see docs/architecture.md).
export const config = {
  matcher: ["/chat", "/chat/:path*", "/viper-api/:path*", "/api/me"],
};
