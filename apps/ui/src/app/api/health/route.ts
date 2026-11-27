/** Identifies the UI for the launcher, independently of core readiness. */
export function GET(): Response {
  return Response.json({ service: "viper-pro-ui" }, { headers: { "Cache-Control": "no-store" } });
}

const MAX_PATH = 120;
const MAX_CODE = 48;

function cleanPath(value: unknown): string {
  if (typeof value !== "string") return "";
  // Strip query/hash so no parameter ever reaches server logs; keep only a short relative path.
  const path = value.split(/[?#]/, 1)[0] ?? "";
  return path.startsWith("/") ? path.slice(0, MAX_PATH) : "";
}

function cleanCode(value: unknown): string {
  return typeof value === "string" ? value.replace(/[^\w.-]/g, "").slice(0, MAX_CODE) : "";
}

/**
 * Lightweight client-side navigation loop telemetry (no tokens, no query params, no PII).
 * Called at most once per burst when safeNavigate blocks a repeat or sees >5 hops in a minute.
 */
export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return new Response(null, { status: 400 });
  const kind = body.kind === "blocked" || body.kind === "burst" ? body.kind : null;
  const to = cleanPath(body.to);
  if (!kind || !to) return new Response(null, { status: 400 });
  const from = cleanPath(body.from);
  const count = typeof body.count === "number" && Number.isFinite(body.count) ? Math.min(999, Math.max(0, Math.floor(body.count))) : 0;
  const code = cleanCode(body.code);
  console.warn("[viper-ui:nav-loop]", JSON.stringify({ kind, from, to, count, ...(code ? { code } : {}) }));
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
