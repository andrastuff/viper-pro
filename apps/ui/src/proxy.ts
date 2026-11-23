import { NextResponse, type NextRequest } from "next/server";
import { guardChatRequest } from "@/lib/auth/guard";
import { launchpadConfig, standaloneAuth } from "@/lib/auth/session";
import { sameOrigin, sessionToken } from "@/lib/auth/session-cookie";
import { setupNeeded } from "@/lib/auth/setup-check";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Next.js 16 Proxy (formerly middleware): sign-in guard for app pages, session injection for API calls. */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path.startsWith("/viper-api/") || path === "/api/me") return standaloneAuth() ? withSession(request, path) : NextResponse.next();
  // Viper Pro first run: nothing else is usable before the owner exists, even with an old token cookie.
  if (standaloneAuth() && (await setupNeeded())) return NextResponse.redirect(new URL("/setup", request.url));
  const decision = guardChatRequest(
    { url: request.url, hasCookie: (name) => Boolean(request.cookies.get(name)?.value) },
    launchpadConfig(),
  );
  return decision.kind === "redirect" ? NextResponse.redirect(decision.location) : NextResponse.next();
}

/**
 * Standalone (Viper Pro): page scripts never hold the session token (HttpOnly cookie, see session-cookie.ts), so the
 * Authorization header they send is replaced by the cookie's token here. A real API token (`vpt_…`, scripts and agents
 * calling through the UI origin) passes unchanged. Requests that change something must come from this origin
 * (CSRF defence on top of SameSite=Lax).
 */
function withSession(request: NextRequest, path: string) {
  const headers = new Headers(request.headers);
  if (/^Bearer\s+vpt_/i.test(headers.get("authorization") ?? "")) return NextResponse.next();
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
  matcher: ["/chat", "/chat/:path*", "/settings", "/settings/:path*", "/viper-api/:path*", "/api/me"],
};
