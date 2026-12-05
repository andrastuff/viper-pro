import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { fail, issues } from "../../auth/http.js";
import { allowsMcpTool, loadMcpHub, runsWithoutApproval } from "./config.js";
import { probeMcpTools } from "./probe.js";
import { MCP_BASE, readMcpStatus, saveMcpServers, serializeChange, withOwner, type McpRouteDeps } from "./routes.js";

const idPattern = /^[a-z][a-z0-9]{0,11}$/;
const toolsQuery = z.object({ id: z.string().regex(idPattern) }).strict();
const denyBody = z.object({ id: z.string().regex(idPattern), deny: z.array(z.string().min(1).max(256)).max(1000) }).strict();

/**
 * A connector's tools, read live from the server (standard MCP tools/list), with what Viper will do with each: enabled
 * or switched off by the owner, and whether it runs without approval (the server's read-only hint) or asks first.
 */
export function registerMcpToolRoutes(app: FastifyInstance, deps: McpRouteDeps): void {
  app.get(`${MCP_BASE}/tools`, withOwner(deps, async (account, request, reply) => {
    const parsed = toolsQuery.safeParse(request.query ?? {});
    if (!parsed.success) return fail(reply, 400, "INVALID_REQUEST", issues(parsed.error));
    const server = (await loadMcpHub(deps.workspaceRoot)).find(item => item.id === parsed.data.id);
    if (!server) return fail(reply, 404, "MCP_SERVER_NOT_FOUND", `Server MCP '${parsed.data.id}' tidak ditemukan.`);
    const bearer = await deps.hub.bearerForAccount(account.id, server).catch(() => null);
    if (bearer === null) return { id: server.id, ok: false, code: "auth_required", message: "Login Google untuk server ini belum siap.", tools: [] };
    const probe = await probeMcpTools(server.url, bearer);
    if (!probe.ok) return { id: server.id, ok: false, code: probe.code, message: probe.message, tools: [] };
    return { id: server.id, ok: true, tools: probe.tools.map(tool => ({ ...tool,
      enabled: allowsMcpTool(server, tool.name),
      approval: runsWithoutApproval(server, tool.name, { readOnlyHint: tool.readOnly, destructiveHint: tool.destructive }) ? "auto" : "ask" })) };
  }, false));

  app.post(`${MCP_BASE}/tools`, withOwner(deps, async (account, request, reply) => {
    const parsed = denyBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, "INVALID_REQUEST", issues(parsed.error));
    return serializeChange(deps.workspaceRoot, async () => {
      const current = await loadMcpHub(deps.workspaceRoot);
      if (!current.some(item => item.id === parsed.data.id)) return fail(reply, 404, "MCP_SERVER_NOT_FOUND", `Server MCP '${parsed.data.id}' tidak ditemukan.`);
      const deny = [...new Set(parsed.data.deny)];
      const validated = await saveMcpServers(deps.workspaceRoot, current.map(item => (item.id === parsed.data.id ? { ...item, deny } : item)));
      deps.hub.reload(validated);
      await deps.onChanged?.();
      return readMcpStatus(deps, account);
    });
  }));
}
