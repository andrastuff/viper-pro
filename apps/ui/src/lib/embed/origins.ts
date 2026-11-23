/**
 * Which host apps may embed viper-ui and receive its postMessage events. Configured with
 * NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS (comma separated, exact origins such as https://workspace.duluin.com).
 * Messages to the parent are sent ONLY to an allowed origin, never to "*". (Shared with U3-03.)
 */
export function allowedEmbedOrigins(raw: string | undefined = process.env.NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS): readonly string[] {
  return (raw ?? "").split(",").map((value) => value.trim()).filter(Boolean).flatMap((value) => {
    try {
      const url = new URL(value);
      return url.origin === value.replace(/\/$/, "") ? [url.origin] : [];
    } catch {
      return [];
    }
  });
}

/** Origin of the embedding page (from document.referrer) when it is allowed; otherwise null. */
export function parentOrigin(referrer: string, allowed: readonly string[] = allowedEmbedOrigins()): string | null {
  try {
    const origin = new URL(referrer).origin;
    return allowed.includes(origin) ? origin : null;
  } catch {
    return null;
  }
}

export interface ViperMessage {
  readonly source: "viper";
  readonly version: 1;
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

let learnedOrigin: string | null = null;

/** Records the origin of a host message that already passed the allowlist and source checks. */
export function learnParentOrigin(origin: string): void {
  learnedOrigin = origin;
}

/**
 * The embedding app's origin, if allowed: location.ancestorOrigins (Chromium/Safari), then the
 * referrer, then the origin of a valid host message. Hosts with Referrer-Policy: no-referrer still work.
 */
export function embedderOrigin(win: Window = window, allowed: readonly string[] = allowedEmbedOrigins()): string | null {
  const ancestor = (win.location as (Location & { ancestorOrigins?: DOMStringList }) | undefined)?.ancestorOrigins?.[0];
  for (const candidate of [ancestor, win.document.referrer, learnedOrigin]) {
    const origin = candidate ? parentOrigin(candidate, allowed) : null;
    if (origin) return origin;
  }
  return null;
}

/** Posts a protocol message to the embedding app if (and only if) its origin is allowed. Returns whether it was sent. */
export function postToParent(type: string, payload: Readonly<Record<string, unknown>> = {}, win: Window = window): boolean {
  const target = embedderOrigin(win);
  if (target === null || win.parent === win) return false;
  const message: ViperMessage = { source: "viper", version: 1, type, payload };
  win.parent.postMessage(message, target);
  return true;
}
