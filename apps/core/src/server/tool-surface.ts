import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { OS_REGISTRY } from "../tools/os/index.js";
import { ToolCatalogIndex, registerToolSearchTool } from "../tools/tool-search.js";
import { registerCodeModeTools } from "../tools/code-mode.js";
import { permittedOsTool } from "../workspace/access.js";
import { osCodeModeHandlers } from "./code-mode-handlers.js";
import type { OsSuiteOptions } from "./os-mcp-server.js";

export function registerToolSearchAndCodeMode(server: McpServer, options: OsSuiteOptions, scope: TrustedScope | undefined) {
  const catalog = new ToolCatalogIndex(
    OS_REGISTRY.map((entry) => ({
      name: entry.name,
      description: entry.description,
      source: "os",
    })),
  );
  registerToolSearchTool(server, () => catalog);

  const allowed = (name: string) => !options.workspaceContext || permittedOsTool(name, options.workspaceContext.operator);
  registerCodeModeTools(server, osCodeModeHandlers(codeModeDispatchOptions(options, scope), scope, allowed));
}

function codeModeDispatchOptions(options: OsSuiteOptions, scope: TrustedScope | undefined) {
  const ctx = options.workspaceContext;
  return {
    workspaceRoot: ctx?.workspaceRoot ?? options.workspaceRoot ?? process.cwd(),
    ...(scope ? { scope } : {}),
    ...(ctx?.isolation ? { isolation: ctx.isolation } : {}),
    ...(ctx?.operator ? { operator: ctx.operator } : {}),
  };
}
