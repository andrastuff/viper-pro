import type { FastifyRequest } from "fastify";
import { loopback } from "./http.js";

/**
 * Who is signing in, for the login limiter and the session list.
 *
 * Browsers reach core through the UI's Next server (/api/auth/*), so the socket address is always loopback. That
 * server forwards the visitor's address in X-Viper-Client-IP (taken from the reverse proxy's X-Forwarded-For or
 * X-Real-IP). It is only trusted from loopback, and it only keys the per-address limit: a spoofed value can dodge
 * that one, never the per-email limit, and can no longer lock every visitor out through one shared "127.0.0.1" bucket.
 */
export function clientAddress(request: FastifyRequest): string {
  const socket = request.socket.remoteAddress ?? "?";
  if (!loopback(request)) return socket;
  const forwarded = request.headers["x-viper-client-ip"];
  const value = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.trim() ?? "";
  return /^[0-9a-fA-F:.]{2,45}$/.test(value) ? value : "local";
}

const BROWSERS: readonly [RegExp, string][] = [[/Edg\//, "Edge"], [/OPR\/|Opera/, "Opera"], [/Firefox\//, "Firefox"],
  [/Chrome\//, "Chrome"], [/Safari\//, "Safari"], [/curl\//, "curl"], [/node|undici/i, "Script"]];
const SYSTEMS: readonly [RegExp, string][] = [[/Windows/, "Windows"], [/Android/, "Android"], [/iPhone|iPad|iOS/, "iOS"],
  [/Mac OS X|Macintosh/, "macOS"], [/Linux/, "Linux"]];

/** "Edge · Windows" from the User-Agent; stored as the session label (no raw User-Agent is kept). */
export function deviceLabel(request: FastifyRequest): string {
  const agent = String(request.headers["user-agent"] ?? "");
  const browser = BROWSERS.find(([pattern]) => pattern.test(agent))?.[1] ?? "Browser";
  const system = SYSTEMS.find(([pattern]) => pattern.test(agent))?.[1];
  return system ? `${browser} · ${system}` : browser;
}
