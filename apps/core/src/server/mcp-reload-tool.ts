import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { OsSuiteOptions } from "./os-mcp-server.js";
import { toolFailure } from "./tool-errors.js";

type Formatter = (toolName: string, value: unknown) => Promise<CallToolResult>;

export function registerMcpReloadTool(server: McpServer, options: OsSuiteOptions, formatted: Formatter) {
  server.registerTool("os_mcp_reload", {
    description: "Hot-reload all MCP tools, installed skills, and workspace extensions without restarting the conversation or server. Call when skills, scripts, or plugins have been added or updated.",
    inputSchema: z.object({ reason: z.string().max(128).optional().describe("Optional short reason for reloading MCP tools/skills (max 128 chars).") }).strict(),
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const refreshedSkills = options.workspaces ? await options.workspaces.refreshAllSkills() : 0;
      if (options.skills) await options.skills.refresh();
      const customReload = options.onReloadMcp ? await options.onReloadMcp() : undefined;
      const skillsCount = options.skills?.loaderRef.list().length ?? 0;
      return formatted("os_mcp_reload", {
        ok: true,
        reloaded: true,
        skillsCount,
        refreshedWorkspaces: refreshedSkills,
        ...(customReload ? { details: customReload } : {}),
        timestamp: Date.now(),
        message: "MCP tools and skills hot-reloaded successfully. Newly installed capabilities are live.",
      });
    } catch (error) {
      return toolFailure(error, options.workspaceRoot);
    }
  });
}
