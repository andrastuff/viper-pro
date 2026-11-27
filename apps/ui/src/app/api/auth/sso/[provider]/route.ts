import { NextResponse, type NextRequest } from "next/server";
import { launchpadConfig, loginUrl } from "@/lib/auth/session";
import { isHttps, sameOrigin } from "@/lib/auth/session-cookie";
import { safeNext } from "@/lib/auth/pro-auth";

const core = () => (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");
const noStore = { "Cache-Control": "no-store" };

function requestOrigin(request: NextRequest): string {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  return `${isHttps(request) ? "https" : "http"}://${host}`;
}

/**
 * POST /api/auth/sso/[provider] — starts Workspace Google, Microsoft, or Duluin sign-in and returns { authUrl }.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ provider: string }> }): Promise<Response> {
  const { provider } = await context.params;
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: { code: "FORBIDDEN_ORIGIN", message: "Cross-site request refused" } }, { status: 403, headers: noStore });
  }
  const body = (await request.json().catch(() => ({}))) as { next?: string };
  const origin = requestOrigin(request);
  const next = safeNext(typeof body.next === "string" ? body.next : null);

  if (provider === "duluin") {
    const returnTo = new URL(next, origin).toString();
    return NextResponse.json({ authUrl: loginUrl(returnTo, launchpadConfig()) }, { headers: noStore });
  }
  if (provider !== "google" && provider !== "microsoft") {
    return NextResponse.json({ error: { code: "NOT_FOUND", message: "Unknown SSO provider" } }, { status: 404, headers: noStore });
  }
  try {
    const upstream = await fetch(`${core()}/api/pro/auth/sso/${provider}/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ origin, next }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
    return NextResponse.json(json, { status: upstream.status, headers: noStore });
  } catch {
    return NextResponse.json({ error: { code: "UNREACHABLE", message: "Viper Pro core is not reachable." } }, { status: 502, headers: noStore });
  }
}
