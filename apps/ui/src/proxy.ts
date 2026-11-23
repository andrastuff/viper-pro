import { NextResponse, type NextRequest } from "next/server";
import { guardChatRequest } from "@/lib/auth/guard";
import { launchpadConfig, standaloneAuth } from "@/lib/auth/session";
import { setupNeeded } from "@/lib/auth/setup-check";

/** Next.js 16 Proxy (formerly middleware): optimistic sign-in guard for the full-page chat. */
export async function proxy(request: NextRequest) {
  // Viper Pro first run: nothing else is usable before the owner exists, even with an old token cookie.
  if (standaloneAuth() && (await setupNeeded())) return NextResponse.redirect(new URL("/setup", request.url));
  const decision = guardChatRequest(
    { url: request.url, hasCookie: (name) => Boolean(request.cookies.get(name)?.value) },
    launchpadConfig(),
  );
  return decision.kind === "redirect" ? NextResponse.redirect(decision.location) : NextResponse.next();
}

// /embed is not guarded here: inside an iframe it must not navigate to the launchpad (see docs/architecture.md).
export const config = {
  matcher: ["/chat", "/chat/:path*"],
};
