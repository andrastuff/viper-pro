import type { TrustedScope } from "viper-engine";
import type { OsSuiteOptions } from "./os-mcp-server.js";
import { workspaceCall, workspaceTarget, workspaceReadOnly } from "../workspace/mcp.js";
import { assertWorkspaceExecution } from "../workspace/security.js";
export async function routeWorkspace(options: OsSuiteOptions, scope: TrustedScope | undefined, body: unknown) {
  if (!options.workspaces) return { options: scope ? { ...options, scope } : options, body };
  if (!scope) throw new Error("Scoped workspace credential required");
  const request = record(body), params = record(request.params), args = record(params.arguments);
  let workspaceId: string | undefined, write = !workspaceReadOnly(String(params.name)), next = body;
  if (request.method === "tools/call" && params.name === "workspace_tool") {
    const call = workspaceCall.parse(args);
    if (!workspaceTarget(call.tool)) throw new Error("Workspace tool is not permitted");
    workspaceId = call.workspaceId; write = !workspaceReadOnly(call.tool);
    next = { ...request, params: { ...params, name: call.tool, arguments: call.input } };
  }
  const context = await options.workspaces.resolve(scope, workspaceId, request.method === "tools/call" && write);
  assertWorkspaceExecution(context);
  return { options: { ...options, ...context, workspaceContext: context }, body: next };
}
function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
