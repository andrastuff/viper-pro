import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyReply, FastifyRequest } from "fastify";
import { scopeFromAuthenticatedIdentity, type ActorId, type AppId } from "viper-engine";
import { viaNetwork } from "../auth/http.js";

/** The WhatsApp bridge and this server share one secret file; only loopback callers that present it may use /api/internal/*. */
export function readLocalQuickReplyToken(): string | null {
  const tokenPath = path.join(os.homedir(), "Library", "Application Support", "viper-whatsapp", "quick-reply.token");
  try {
    if (!fs.existsSync(tokenPath)) return null;
    const tok = fs.readFileSync(tokenPath, "utf8").trim();
    return tok.length >= 32 ? tok : null;
  } catch {
    return null;
  }
}

/** Constant-time comparison, so response timing does not reveal how much of a guessed token was right. */
function sameToken(expected: string, provided: string): boolean {
  const a = Buffer.from(expected), b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isLoopback(ip: string | undefined): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

/** Refuses non-loopback callers (403) and wrong or missing tokens (401) by sending the reply itself; true when the call may go on. */
export function internalGuard(request: FastifyRequest, reply: FastifyReply): boolean {
  // Requests forwarded by the web UI's proxy arrive from 127.0.0.1 too; the proxy marks remote visitors, so refuse those as well.
  if (!isLoopback(request.ip) || viaNetwork(request)) { void reply.code(403).send({ ok: false, error: "loopback_only" }); return false; }
  const expected = readLocalQuickReplyToken();
  const provided = request.headers["x-quick-reply-token"];
  if (!expected || typeof provided !== "string" || !sameToken(expected, provided)) { void reply.code(401).send({ ok: false, error: "unauthorized" }); return false; }
  return true;
}

/** Engine scope of the server owner, who the internal routes act for. */
export function ownerScope(owner: { readonly actorId: string }) {
  return scopeFromAuthenticatedIdentity({ actorId: owner.actorId as ActorId, appId: "viper-pro" as AppId });
}
