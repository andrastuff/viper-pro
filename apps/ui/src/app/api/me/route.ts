import { standaloneAuth } from "@/lib/auth/session";

/**
 * GET /api/me: the signed-in user's display profile (name, email) for the account menu.
 * Validates the launchpad token with SSO server-side, like viper-host, and returns display fields only.
 * Never returns or logs the token. Needs SSO_API_URL (e.g. http://127.0.0.1:8010/api).
 */
const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request): Promise<Response> {
  const token = bearer(request);
  const base = (process.env.SSO_API_URL ?? "").replace(/\/$/, "");
  if (token === "") return json({ error: "unauthenticated" }, 401);
  // Standalone (viper-pro accounts): the profile comes from core's /api/pro/auth/me.
  if (standaloneAuth()) return proProfile(token);
  if (base === "") return json({ error: "unavailable" }, 503);
  try {
    const response = await fetch(`${base}/users/signin-cookies`, {
      headers: { Authorization: `Bearer ${token}`, "X-Account-Type": "launchpad_workspace", Accept: "application/json" },
      signal: AbortSignal.timeout(8_000), redirect: "error", cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) return json({ error: "unauthenticated" }, 401);
    if (!response.ok) return json({ error: "unavailable" }, 503);
    return json(displayProfile(await response.json()));
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}

function bearer(request: Request): string {
  return request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
}

/** { user: { name, email } } or a flat profile → only the fields the menu shows. */
export function displayProfile(body: unknown): { name: string; email: string } {
  const root = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const user = (root.user && typeof root.user === "object" ? root.user : root) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return { name: text(user.name) || text(user.username), email: text(user.email) };
}

async function proProfile(token: string): Promise<Response> {
  const core = (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");
  try {
    const response = await fetch(`${core}/api/pro/auth/me`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5_000), cache: "no-store" });
    if (response.status === 401) return json({ error: "unauthenticated" }, 401);
    if (!response.ok) return json({ error: "unavailable" }, 503);
    const { account } = (await response.json()) as { account?: { displayName?: string; username?: string } };
    return json({ name: account?.displayName ?? "", email: account?.username ? `@${account.username}` : "" });
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}
