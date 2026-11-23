import type http from "node:http";
import type { TrustedScope } from "viper-engine";
import type { OsSuiteOptions } from "./os-mcp-server.js";
import { routeWorkspace } from "./workspace-routing.js";
import { serveMedia } from "./media-files.js";
export async function handleMedia(req: http.IncomingMessage, res: http.ServerResponse, options: OsSuiteOptions, scope?: TrustedScope) {
  if (!/^\/(charts|videos)\//.test(req.url ?? "")) return false;
  try {
    const id = new URL(req.url ?? "", "http://localhost").searchParams.get("workspaceId");
    const body = id ? { method: "tools/call", params: { name: "workspace_tool", arguments: { workspaceId: id, tool: "os_directory_list", input: { path: "." } } } } : {};
    const routed = await routeWorkspace(options, scope, body);
    return serveMedia(req, res, routed.options.workspaceRoot ?? ".");
  } catch { res.writeHead(403).end(); return true; }
}
