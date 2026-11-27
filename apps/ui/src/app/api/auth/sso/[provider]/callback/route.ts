import { NextResponse, type NextRequest } from "next/server";
import { isHttps, remoteVisitor, setSession, visitorAddress } from "@/lib/auth/session-cookie";
import { safeNext } from "@/lib/auth/pro-auth";

const core = () => (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");

function requestOrigin(request: NextRequest): string {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  return `${isHttps(request) ? "https" : "http"}://${host}`;
}

function loginErrorRedirect(origin: string, message: string): NextResponse {
  const url = new URL("/login", origin);
  url.searchParams.set("sso_error", message);
  return NextResponse.redirect(url, { headers: { "Cache-Control": "no-store" } });
}

function visitor(request: NextRequest): Record<string, string> {
  const address = visitorAddress(request.headers);
  return {
    "User-Agent": request.headers.get("user-agent")?.slice(0, 300) ?? "",
    ...(address ? { "X-Viper-Client-IP": address } : {}),
    ...(remoteVisitor(request.headers) ? { "X-Viper-Remote": "1" } : {}),
  };
}

interface CallbackPayload {
  readonly token?: string;
  readonly expiresAt?: string | null;
  readonly next?: string;
  readonly account?: { readonly onboarded?: boolean };
  readonly error?: { readonly message?: string };
}

async function exchangeCallback(provider: string, code: string, state: string, request: NextRequest): Promise<
  | { readonly ok: true; readonly token: string; readonly expiresAt: string | null; readonly dest: string }
  | { readonly ok: false; readonly message: string }
> {
  try {
    const upstream = await fetch(`${core()}/api/pro/auth/sso/${provider}/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...visitor(request) },
      body: JSON.stringify({ code, state }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await upstream.json().catch(() => ({}))) as CallbackPayload;
    if (!upstream.ok || !json.token) return { ok: false, message: json.error?.message ?? "Gagal masuk dengan SSO." };
    const dest = json.account?.onboarded === false ? "/setup" : safeNext(json.next ?? null);
    return { ok: true, token: json.token, expiresAt: json.expiresAt ?? null, dest };
  } catch {
    return { ok: false, message: "Server Viper Pro belum bisa dihubungi." };
  }
}

/**
 * GET /api/auth/sso/[provider]/callback — receives Google/Microsoft OAuth redirect, exchanges code via core,
 * sets the HttpOnly session cookie, and redirects to /chat (or /setup if onboarding is unfinished).
 */
export async function GET(request: NextRequest, context: { params: Promise<{ provider: string }> }): Promise<Response> {
  const { provider } = await context.params;
  const origin = requestOrigin(request);
  if (provider !== "google" && provider !== "microsoft") return loginErrorRedirect(origin, "Provider SSO tidak dikenal.");
  const params = request.nextUrl.searchParams;
  const oauthError = params.get("error");
  if (oauthError) {
    return loginErrorRedirect(origin, oauthError === "access_denied" ? "Akses dibatalkan di halaman login." : `SSO error: ${oauthError}`);
  }
  const code = params.get("code") ?? "";
  const state = params.get("state") ?? "";
  if (!code || !state) return loginErrorRedirect(origin, "Respons SSO tidak lengkap.");

  const result = await exchangeCallback(provider, code, state, request);
  if (!result.ok) return loginErrorRedirect(origin, result.message);
  const response = NextResponse.redirect(new URL(result.dest, origin), { headers: { "Cache-Control": "no-store" } });
  setSession(response.cookies, result.token, result.expiresAt, isHttps(request));
  return response;
}
