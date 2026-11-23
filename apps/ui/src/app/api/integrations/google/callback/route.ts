import type { NextRequest } from "next/server";
import { sessionToken } from "@/lib/auth/session-cookie";

/**
 * GET /api/integrations/google/callback?code&state — where Google sends the browser after consent (Settings →
 * Plugins → Google). The session cookie identifies the account; core checks the state (bound to that account, single
 * use, 10 minutes) and the PKCE verifier. The page announces the result on a BroadcastChannel (the settings window is
 * listening; window.opener does not survive Google's COOP), closes when it is the popup, else returns to the chat.
 */
const core = () => (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");

export async function GET(request: NextRequest): Promise<Response> {
  const params = request.nextUrl.searchParams;
  const token = sessionToken(request.cookies);
  let result: { ok: boolean; message: string };
  if (params.get("error")) result = { ok: false, message: params.get("error") === "access_denied" ? "Akses tidak diberikan di halaman Google." : `Google: ${params.get("error")}` };
  else if (!token) result = { ok: false, message: "Sesi Viper berakhir. Masuk lagi, lalu hubungkan ulang." };
  else result = await finish(token, params.get("code") ?? "", params.get("state") ?? "");
  return new Response(page(result), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'", "Referrer-Policy": "no-referrer" } });
}

async function finish(token: string, code: string, state: string): Promise<{ ok: boolean; message: string }> {
  try {
    const response = await fetch(`${core()}/api/pro/integrations/google/callback`, { method: "POST", cache: "no-store",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ code, state }),
      signal: AbortSignal.timeout(20_000) });
    if (response.ok) return { ok: true, message: "Google terhubung." };
    const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    return { ok: false, message: body.error?.message ?? `Gagal (HTTP ${response.status}).` };
  } catch {
    return { ok: false, message: "Server Viper Pro tidak bisa dihubungi." };
  }
}

/** Minimal page: notify the opener (same origin only), close; otherwise show the result and return to the chat. */
function page(result: { ok: boolean; message: string }): string {
  const payload = JSON.stringify({ type: "viper-google-oauth", ...result }).replace(/</g, "\\u003c");
  const text = result.message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Google · Viper Pro</title><style>body{font:15px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;
background:#fafafa;color:#18181b}div{text-align:center}b{display:block;font-size:40px;margin-bottom:8px}@media(prefers-color-scheme:dark){body{background:#09090b;color:#fafafa}}</style></head>
<body><div><b>${result.ok ? "✓" : "!"}</b>${text}<p style="opacity:.6">Kembali ke Viper…</p></div>
<script>const r=${payload};
try{var c=new BroadcastChannel(r.type);c.postMessage(r);c.close();}catch(e){}
// close() only works for the popup Viper opened; in a normal tab it does nothing and the page returns to the chat.
setTimeout(function(){window.close();setTimeout(function(){location.replace("/chat")},300)},${result.ok ? 900 : 4000});</script></body></html>`;
}
