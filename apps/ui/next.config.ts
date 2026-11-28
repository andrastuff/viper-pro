import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { allowedEmbedOrigins } from "./src/lib/embed/origins";
import { securityHeaders } from "./src/lib/embed/security-headers";
import fs from "node:fs";
import path from "node:path";

// Monorepo: one .env at the repo root holds both the CORE and the UI sections. Next only reads apps/ui/.env*, so load
// the root file too. Not @next/env's loadEnvConfig: it caches Next's own first load and silently ignores a second
// directory. process.loadEnvFile never overrides values already set (Docker build args, CI win). The browser only
// ever receives NEXT_PUBLIC_* values, never the core secrets in the same file.
const rootEnv = path.resolve(process.cwd(), "..", "..", ".env");
if (fs.existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  // Self-contained server in .next/standalone for this repo's Compose (docs/deployment.md).
  output: "standalone",
  // The dev "N" badge sits on top of the composer inside the narrow embed panel.
  devIndicators: false,
  // gzip in Next buffers proxied Server-Sent Events (run events arrived only when the run ended).
  // Compression belongs to the reverse proxy (nginx), which must also not buffer /viper-api/*.
  compress: false,
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Reusing the dev cache across a restart can leave Turbopack sending repeated "HMR hash mismatch" reloads.
    turbopackFileSystemCacheForDev: false,
  },
  // Public values (not secrets) that both the proxy (server) and the browser need under their own names.
  env: {
    LAUNCHPAD_URL: process.env.LAUNCHPAD_URL ?? "http://localhost:3003",
    LAUNCHPAD_ACCOUNT_TYPE: process.env.LAUNCHPAD_ACCOUNT_TYPE ?? "launchpad_workspace",
    // true = viper-pro owns auth (no launchpad SSO); false = existing SSO flow. Baked at build like the values above.
    STANDALONE_AUTH: process.env.STANDALONE_AUTH === "true" ? "true" : "false",
  },
  // Same-origin API: the browser calls /viper-api/* on viper-ui and Next forwards it to viper-host, so no
  // CORS is needed and viper-host can stay on an internal address (docs/decisions.md A-09).
  // U3-04: only /embed may be framed, and only by NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS (clickjacking on approvals).
  async headers() {
    return securityHeaders(process.env.NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS).map((rule) => ({ ...rule, headers: [...rule.headers] }));
  },
  async rewrites() {
    const target = (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");
    return [{ source: "/viper-api/:path*", destination: `${target}/:path*` }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

/**
 * A production image without allowed embed origins would refuse every host frame and drop every
 * postMessage, so the panel would look broken everywhere: fail the build instead.
 */
export default function config(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD && allowedEmbedOrigins().length === 0) {
    throw new Error("NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS must list the host app origins (e.g. https://workspace.duluin.com)");
  }
  return nextConfig;
}
