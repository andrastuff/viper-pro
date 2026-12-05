import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { bearer, fail, issues } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import { GOOGLE_SERVICES } from "../google/oauth.js";
import { ALL, loadMcpHub, parseMcpHubConfig, type ExternalMcpServer } from "./config.js";
import { registerMcpToolRoutes } from "./tool-routes.js";
import { registerMcpOAuthRoutes } from "./oauth-routes.js";
import { probeMcpTools } from "./probe.js";
import type { McpOAuth } from "./oauth.js";
import type { McpHub } from "./hub.js";

export const MCP_BASE = "/api/pro/integrations/mcp";

const idPattern = /^[a-z][a-z0-9]{0,11}$/;
const toggleBody = z.object({ id: z.string().regex(idPattern), enabled: z.boolean() }).strict();
const removeBody = z.object({ id: z.string().regex(idPattern) }).strict();
const saveBody = z.object({
  id: z.string().regex(idPattern),
  url: z.string().url().max(2048),
  // Standard connector: name + URL. Omitted lists mean every tool the server offers (read-only hints run without approval).
  allow: z.array(z.string().min(1).max(256)).min(1).max(1000).default([ALL]),
  readOnly: z.array(z.string().min(1).max(256)).max(1000).default([ALL]),
  roles: z.array(z.enum(["owner", "user"])).min(1).max(2).default(["owner"]),
  /** Omitted: detected like a standard MCP client (the server answers 401/403 → OAuth login, otherwise none). */
  authKind: z.enum(["none", "google", "oauth"]).optional(),
  clientId: z.string().min(1).max(512).optional(),
  clientSecret: z.string().min(1).max(2048).optional(),
  authServices: z.array(z.enum(GOOGLE_SERVICES)).max(GOOGLE_SERVICES.length).default([]),
}).strict();

export interface McpRouteDeps {
  readonly store: Pick<AuthStore, "identify">;
  readonly workspaceRoot: string;
  readonly hub: Pick<McpHub, "reload" | "readinessForAccount" | "bearerForAccount">;
  readonly onChanged?: () => Promise<unknown>;
  /** Standard MCP OAuth logins; absent: OAuth servers cannot be connected. */
  readonly oauth?: McpOAuth;
}

type Handler = (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

export function withOwner(deps: McpRouteDeps, handler: Handler, sessionOnly = true) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.store.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) {
      return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    }
    if (account.role !== "owner") {
      return fail(reply, 403, "OWNER_REQUIRED", "Hanya pemilik workspace yang dapat mengubah server MCP.");
    }
    return handler(account, request, reply);
  };
}

function configPathOf(root: string): string {
  return path.join(root, "config", "mcp-servers.json");
}

export async function readMcpStatus(deps: McpRouteDeps, account: Account) {
  const servers = await loadMcpHub(deps.workspaceRoot);
  const items = await Promise.all(servers.map(async (server) => ({
    id: server.id,
    url: server.url,
    enabled: server.enabled,
    roles: server.roles,
    allowAll: server.allow.includes(ALL),
    allowCount: server.allow.length,
    deny: server.deny,
    denyCount: server.deny.length,
    readOnlyCount: server.readOnly.length,
    authKind: server.auth.kind,
    authServices: server.auth.kind === "google" ? server.auth.services : [],
    authorizationReady: await deps.hub.readinessForAccount(account.id, server),
  })));
  return {
    configPath: configPathOf(deps.workspaceRoot),
    servers: items,
  };
}

export async function saveMcpServers(root: string, servers: readonly ExternalMcpServer[]): Promise<readonly ExternalMcpServer[]> {
  const validated = parseMcpHubConfig({ servers: [...servers] });
  const target = configPathOf(root);
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(temp, `${JSON.stringify({ servers: validated }, null, 2)}\n`, "utf8");
  await fs.rename(temp, target);
  return validated;
}

async function handleToggle(deps: McpRouteDeps, account: Account, request: FastifyRequest, reply: FastifyReply) {
  const parsed = toggleBody.safeParse(request.body ?? {});
  if (!parsed.success) return fail(reply, 400, "INVALID_REQUEST", issues(parsed.error));

  let current: ExternalMcpServer[];
  try { current = await loadMcpHub(deps.workspaceRoot); }
  catch { return fail(reply, 400, "MCP_CONFIG_INVALID", "Konfigurasi server MCP tidak valid."); }
  if (!current.some((s) => s.id === parsed.data.id)) {
    return fail(reply, 404, "MCP_SERVER_NOT_FOUND", `Server MCP '${parsed.data.id}' tidak ditemukan.`);
  }
  const next = current.map((s) => (s.id === parsed.data.id ? { ...s, enabled: parsed.data.enabled } : s));
  const validated = await saveMcpServers(deps.workspaceRoot, next);
  deps.hub.reload(validated);
  await deps.onChanged?.();
  return readMcpStatus(deps, account);
}

const pendingChanges = new Map<string, Promise<unknown>>();
export async function serializeChange<T>(root: string, work: () => Promise<T>): Promise<T> {
  const previous = pendingChanges.get(root) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  pendingChanges.set(root, next);
  try { return await next; }
  finally { if (pendingChanges.get(root) === next) pendingChanges.delete(root); }
}

async function handleReload(deps: McpRouteDeps, account: Account, reply: FastifyReply) {
  try {
    const servers = await loadMcpHub(deps.workspaceRoot);
    deps.hub.reload(servers);
    await deps.onChanged?.();
    return readMcpStatus(deps, account);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Konfigurasi config/mcp-servers.json tidak valid.";
    return fail(reply, 400, "MCP_CONFIG_INVALID", msg);
  }
}

async function detectedAuth(url: string): Promise<"oauth" | "none"> {
  const probe = await probeMcpTools(url, undefined, 8000);
  return !probe.ok && probe.code === "auth_required" ? "oauth" : "none";
}

/** The server's auth: as given, else detected (401/403 without credentials → standard MCP OAuth). */
async function authOf(data: z.infer<typeof saveBody>): Promise<ExternalMcpServer["auth"]> {
  const kind = data.authKind ?? await detectedAuth(data.url);
  if (kind === "google") return { kind: "google", services: data.authServices };
  if (kind === "oauth") return { kind: "oauth", ...(data.clientId ? { clientId: data.clientId } : {}) };
  return { kind: "none" };
}

function buildServerEntry(data: z.infer<typeof saveBody>, auth: ExternalMcpServer["auth"]): ExternalMcpServer {
  return {
    id: data.id,
    url: data.url,
    enabled: true,
    roles: data.roles,
    allow: data.allow,
    deny: [],
    readOnly: data.readOnly,
    auth,
  };
}

async function handleSave(deps: McpRouteDeps, account: Account, request: FastifyRequest, reply: FastifyReply) {
  const parsed = saveBody.safeParse(request.body ?? {});
  if (!parsed.success) return fail(reply, 400, "INVALID_REQUEST", issues(parsed.error));
  const entry = buildServerEntry(parsed.data, await authOf(parsed.data));
  if (entry.auth.kind === "oauth") await deps.oauth?.saveClientSecret(entry.id, parsed.data.clientSecret);
  try {
    const current = await loadMcpHub(deps.workspaceRoot);
    const exists = current.some((s) => s.id === entry.id);
    const next = exists ? current.map((s) => (s.id === entry.id ? { ...entry, enabled: s.enabled, deny: s.deny } : s)) : [...current, entry];
    const validated = await saveMcpServers(deps.workspaceRoot, next);
    deps.hub.reload(validated);
    await deps.onChanged?.();
    return readMcpStatus(deps, account);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Konfigurasi server MCP tidak valid.";
    return fail(reply, 400, "MCP_CONFIG_INVALID", msg);
  }
}

async function handleRemove(deps: McpRouteDeps, account: Account, request: FastifyRequest, reply: FastifyReply) {
  const parsed = removeBody.safeParse(request.body ?? {});
  if (!parsed.success) return fail(reply, 400, "INVALID_REQUEST", issues(parsed.error));
  const current = await loadMcpHub(deps.workspaceRoot);
  const removed = current.find((s) => s.id === parsed.data.id);
  if (!removed) {
    return fail(reply, 404, "MCP_SERVER_NOT_FOUND", `Server MCP '${parsed.data.id}' tidak ditemukan.`);
  }
  await deps.oauth?.disconnect(account.id, parsed.data.id, removed.url);
  const validated = await saveMcpServers(deps.workspaceRoot, current.filter((s) => s.id !== parsed.data.id));
  deps.hub.reload(validated);
  await deps.onChanged?.();
  return readMcpStatus(deps, account);
}

export function registerMcpRoutes(app: FastifyInstance, deps: McpRouteDeps): void {
  app.get(MCP_BASE, withOwner(deps, async (account, _req, reply) => {
    try {
      return await readMcpStatus(deps, account);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Konfigurasi config/mcp-servers.json tidak valid.";
      return fail(reply, 400, "MCP_CONFIG_INVALID", msg);
    }
  }, false));
  app.post(`${MCP_BASE}/toggle`, withOwner(deps, async (account, req, reply) =>
    serializeChange(deps.workspaceRoot, () => handleToggle(deps, account, req, reply))));
  app.post(`${MCP_BASE}/save`, withOwner(deps, async (account, req, reply) =>
    serializeChange(deps.workspaceRoot, () => handleSave(deps, account, req, reply))));
  app.post(`${MCP_BASE}/remove`, withOwner(deps, async (account, req, reply) =>
    serializeChange(deps.workspaceRoot, () => handleRemove(deps, account, req, reply))));
  app.post(`${MCP_BASE}/reload`, withOwner(deps, async (account, _req, reply) =>
    serializeChange(deps.workspaceRoot, () => handleReload(deps, account, reply))));
  registerMcpToolRoutes(app, deps);
  registerMcpOAuthRoutes(app, deps);
}
