import { NextResponse, type NextRequest } from "next/server";
import { clearSession, isHttps, remoteVisitor, sameOrigin, sessionToken, setSession, visitorAddress, BROWSER_SESSION } from "@/lib/auth/session-cookie";

/**
 * POST /api/auth/login | setup | logout (STANDALONE_AUTH): the Next server talks to core and keeps the session token
 * in an HttpOnly cookie; the browser only gets the account and a placeholder token ("session").
 */
const CORE_PATH: Readonly<Record<string, string>> = { login: "/api/pro/auth/login", setup: "/api/pro/setup", logout: "/api/pro/auth/logout" };
const core = () => (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest, context: { params: Promise<{ action: string }> }): Promise<Response> {
  const { action } = await context.params;
  const path = CORE_PATH[action];
  if (!path) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Unknown action" } }, { status: 404 });
  if (!sameOrigin(request)) return NextResponse.json({ error: { code: "FORBIDDEN_ORIGIN", message: "Cross-site request refused" } }, { status: 403 });
  const https = isHttps(request);
  if (action === "logout") return logout(request, path, https);
  try {
    const upstream = await fetch(`${core()}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...visitor(request) },
      body: await request.text(), cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const json = (await upstream.json().catch(() => ({}))) as { token?: string; expiresAt?: string | null; account?: unknown; error?: unknown };
    if (!upstream.ok || !json.token) return NextResponse.json(json, { status: upstream.ok ? 502 : upstream.status, headers: noStore });
    const response = NextResponse.json({ token: BROWSER_SESSION, expiresAt: json.expiresAt ?? null, account: json.account }, { headers: noStore });
    setSession(response.cookies, json.token, json.expiresAt ?? null, https);
    return response;
  } catch {
    return NextResponse.json({ error: { code: "UNREACHABLE", message: "Viper Pro core is not reachable." } }, { status: 502, headers: noStore });
  }
}

/** Browser (session label), address (login limit) and whether the visitor came over the network (setup code). */
function visitor(request: NextRequest): Record<string, string> {
  const address = visitorAddress(request.headers);
  return { "User-Agent": request.headers.get("user-agent")?.slice(0, 300) ?? "", ...(address ? { "X-Viper-Client-IP": address } : {}),
    ...(remoteVisitor(request.headers) ? { "X-Viper-Remote": "1" } : {}) };
}

async function logout(request: NextRequest, path: string, https: boolean): Promise<Response> {
  const token = sessionToken(request.cookies);
  if (token) {
    await fetch(`${core()}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(10_000) })
      .catch(() => undefined); // the cookie is removed either way
  }
  const response = new NextResponse(null, { status: 204, headers: noStore });
  clearSession(response.cookies, https);
  return response;
}
