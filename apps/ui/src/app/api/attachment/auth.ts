import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { guardChatRequest } from "@/lib/auth/guard";
import { launchpadConfig, standaloneAuth } from "@/lib/auth/session";
import { sameOrigin, sessionToken } from "@/lib/auth/session-cookie";

/**
 * Who may read or upload attachments. Review 2026-11-30: the route only checked that a session cookie EXISTED, so any
 * value read uploaded files, and POST (which also prunes the input folder) had no check at all.
 * - Viper Pro (standalone): the session token (HttpOnly cookie, or a `vpt_` API token) is validated by core
 *   (/api/pro/auth/me). A valid answer is cached for CACHE_MS by token hash, so a chat full of thumbnails is one lookup.
 * - Embedded/launchpad mode: the same sign-in check the chat pages use.
 * Uploads must also come from this origin (CSRF), as the /viper-api proxy requires for every non-GET request.
 */
export type AttachmentAuth = { readonly ok: true } | { readonly ok: false; readonly status: 401 | 403 | 503 };

const CACHE_MS = 60_000;
const valid = new Map<string, number>();

function bearerToken(request: NextRequest): string | undefined {
  const header = request.headers.get("authorization") ?? "";
  return /^Bearer\s+vpt_/i.test(header) ? header.replace(/^Bearer\s+/i, "").trim() : undefined;
}

async function coreAccepts(token: string, now: number): Promise<AttachmentAuth> {
  const key = createHash("sha256").update(token).digest("hex");
  if ((valid.get(key) ?? 0) > now) return { ok: true };
  const core = (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");
  try {
    const response = await fetch(`${core}/api/pro/auth/me`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5_000), cache: "no-store" });
    if (response.status === 401 || response.status === 403) return { ok: false, status: 401 };
    if (!response.ok) return { ok: false, status: 503 };
    valid.set(key, now + CACHE_MS);
    if (valid.size > 500) valid.delete(valid.keys().next().value as string);
    return { ok: true };
  } catch {
    return { ok: false, status: 503 };
  }
}

export async function authorizeAttachment(request: NextRequest, write: boolean, now = Date.now()): Promise<AttachmentAuth> {
  if (write && !sameOrigin(request) && !bearerToken(request)) return { ok: false, status: 403 };
  if (!standaloneAuth()) {
    const decision = guardChatRequest({ url: request.url, hasCookie: (name) => Boolean(request.cookies.get(name)?.value) }, launchpadConfig());
    return decision.kind === "redirect" ? { ok: false, status: 401 } : { ok: true };
  }
  const token = bearerToken(request) ?? sessionToken(request.cookies);
  return token ? coreAccepts(token, now) : { ok: false, status: 401 };
}

/** Tests only. */
export function clearAttachmentAuthCache() { valid.clear(); }
