/**
 * Security headers for viper-ui pages (U3-04). Used by next.config.ts headers().
 *
 * Clickjacking is the main risk: a framed /chat could trick a user into pressing "Setujui" on a
 * write action. So ONLY /embed may be framed, and only by the host apps in
 * NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS; every other page refuses framing entirely.
 * Kept free of Next imports so it can be unit tested.
 */
export interface HeaderRule {
  readonly source: string;
  readonly headers: readonly { readonly key: string; readonly value: string }[];
}

const COMMON = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Cross-origin requests carry only the origin; the embed bridge needs no more than that.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

/** Exact http(s) origins only; anything else (paths, wildcards, junk) is dropped. */
export function frameAncestors(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((value) => value.trim().replace(/\/$/, "")).filter((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === "https:" || url.protocol === "http:") && url.origin === value;
    } catch {
      return false;
    }
  });
}

/**
 * The loader (embed.js) is fetched by every host page under a fixed URL (/embed/v1.js), so a long cache would
 * keep old loaders alive for days after a release. Browsers and proxies may store it but must revalidate on
 * each use (cheap 304 via ETag). The panel's host-info handshake still covers tabs opened before a release.
 */
export const LOADER_CACHE_CONTROL = "public, max-age=0, must-revalidate";

export function securityHeaders(allowedOrigins: string | undefined): HeaderRule[] {
  const ancestors = frameAncestors(allowedOrigins);
  return [
    {
      // Everything except /embed: never framed.
      source: "/((?!embed$|embed/).*)",
      headers: [...COMMON, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, { key: "X-Frame-Options", value: "DENY" }],
    },
    {
      // The panel: framed only by allowed host apps. No X-Frame-Options (it cannot express an allowlist).
      source: "/embed",
      headers: [...COMMON, { key: "Content-Security-Policy", value: `frame-ancestors ${["'self'", ...ancestors].join(" ")}` }],
    },
    {
      // The loader script(s) under /embed/ (not the /embed page itself: ":path+" needs at least one segment).
      source: "/embed/:path+",
      headers: [...COMMON, { key: "Cache-Control", value: LOADER_CACHE_CONTROL }],
    },
  ];
}
