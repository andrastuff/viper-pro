import { NextResponse, type NextRequest } from "next/server";
import { guardChatRequest } from "@/lib/auth/guard";
import { launchpadConfig } from "@/lib/auth/session";

/** Next.js 16 Proxy (formerly middleware): optimistic sign-in guard for the full-page chat. */
export function proxy(request: NextRequest) {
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
