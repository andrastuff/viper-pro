import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { fail, issues } from "../../auth/http.js";
import { loadMcpHub } from "./config.js";
import { MCP_BASE, readMcpStatus, withOwner, type McpRouteDeps } from "./routes.js";

/** Path of the UI route that receives the authorization server's redirect (apps/ui/src/app/api/integrations/mcp/callback). */
export const MCP_CALLBACK_PATH = "/api/integrations/mcp/callback";

const idPattern = /^[a-z][a-z0-9]{0,11}$/;
const startBody = z.object({ id: z.string().regex(idPattern), origin: z.string().url().max(300) }).strict();
const callbackBody = z.object({ code: z.string().min(1).max(4000), state: z.string().min(8).max(200) }).strict();
const idBody = z.object({ id: z.string().regex(idPattern) }).strict();

/**
 * Login for MCP servers that use standard MCP OAuth: start (returns the authorization URL the browser opens), callback
 * (code + state from the UI callback page, bound to this account) and disconnect. Browser session only, like Google.
 */
export function registerMcpOAuthRoutes(app: FastifyInstance, deps: McpRouteDeps): void {
  app.post(`${MCP_BASE}/oauth/start`, withOwner(deps, async (account, request, reply) => {
    const body = startBody.safeParse(request.body ?? {});
    if (!body.success) return fail(reply, 400, "INVALID_REQUEST", issues(body.error));
    const server = (await loadMcpHub(deps.workspaceRoot)).find(item => item.id === body.data.id);
    if (!server) return fail(reply, 404, "MCP_SERVER_NOT_FOUND", `Server MCP '${body.data.id}' tidak ditemukan.`);
    if (server.auth.kind !== "oauth" || !deps.oauth) return fail(reply, 400, "MCP_OAUTH_UNSUPPORTED", "Server ini tidak memakai login OAuth.");
    try {
      const authUrl = await deps.oauth.begin(account.id, server, `${new URL(body.data.origin).origin}${MCP_CALLBACK_PATH}`);
      if (authUrl) return { authUrl };
      await deps.onChanged?.();
      return { authorized: true, status: await readMcpStatus(deps, account) };
    } catch (error) {
      return fail(reply, 502, "MCP_OAUTH_FAILED", `Login ke server MCP gagal dimulai: ${message(error)}`);
    }
  }));
  app.post(`${MCP_BASE}/oauth/callback`, withOwner(deps, async (account, request, reply) => {
    const body = callbackBody.safeParse(request.body ?? {});
    if (!body.success) return fail(reply, 400, "INVALID_REQUEST", issues(body.error));
    if (!deps.oauth) return fail(reply, 400, "MCP_OAUTH_UNSUPPORTED", "Login OAuth MCP tidak tersedia.");
    try {
      const server = await deps.oauth.complete(account.id, body.data.code, body.data.state);
      await deps.onChanged?.();
      return { id: server.id, status: await readMcpStatus(deps, account) };
    } catch (error) {
      return fail(reply, 400, "MCP_OAUTH_FAILED", message(error));
    }
  }));
  app.post(`${MCP_BASE}/oauth/disconnect`, withOwner(deps, async (account, request, reply) => {
    const body = idBody.safeParse(request.body ?? {});
    if (!body.success) return fail(reply, 400, "INVALID_REQUEST", issues(body.error));
    const servers = await loadMcpHub(deps.workspaceRoot).catch(() => []);
    const server = servers.find(item => item.id === body.data.id);
    await deps.oauth?.disconnect(account.id, body.data.id, server?.url);
    await deps.onChanged?.();
    return readMcpStatus(deps, account);
  }));
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300);
}
