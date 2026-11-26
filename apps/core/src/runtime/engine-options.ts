import { subAgentEngineOptions } from "../agents/run-model.js";
import type { EngineHttpOptions, ViperEngineOptions, TrustedScope } from "viper-engine";
import { parseId, parseMessage } from "viper-engine";
import type { AppConfig } from "../config/env.js";
import { osConnectionId } from "./connection-scope.js";
import { OS_TOOLS_DEFINITIONS } from "../tools/os/index.js";
import { createProInstructions } from "./instructions.js";
import { promptMessagesV2, promptVersion } from "./instructions-v2.js";
import { resolveModelContextBudget } from "../models/context-window.js";
import { followParentByEnv, subAgentsEnabled } from "../agents/run-model.js";
import { decideProTool, requestsRendering } from "./tool-policy.js";
export { createProInstructions } from "./instructions.js";
export interface EngineAdaptersOptions {
  readonly config: AppConfig;
  readonly osMcpUrl: string;
  readonly osMcpToken: string;
  readonly credentialForScope?: (scope: TrustedScope) => string;
  readonly activeModel?: () => { readonly provider: string; readonly model: string };
}
export function createProEngineAdapters({ config, osMcpUrl, osMcpToken, credentialForScope, activeModel }: EngineAdaptersOptions) {
  const readOnly = new Set(OS_TOOLS_DEFINITIONS.filter(tool => tool.annotations?.readOnlyHint).map(tool => tool.name));
  readOnly.add("skill_list"); readOnly.add("skill_read"); readOnly.add("viper_status"); readOnly.add("os_mcp_reload");
  readOnly.add("python_environment_info"); readOnly.add("job_status"); readOnly.add("job_list");
  for (const name of ["procedure_search", "procedure_read", "procedure_proposals", "procedure_outcome", "procedure_runs", "procedure_proposal_read"]) readOnly.add(name);
  for (const name of ["workspace_list", "progress_read", "progress_list", "evolution_list", "evolution_read"]) readOnly.add(name);
  for (const name of ["conversation_recent", "conversation_search", "conversation_read"]) readOnly.add(name);
  const options: Omit<ViperEngineOptions, "model"> = {
    approvalTtlMs: config.approvalTtlMs,
    limits: config.limits,
    userMemory: config.userMemory, budgetProfiles: config.budgetProfiles, toolDiscovery: config.toolDiscovery,
    ...subAgentEngineOptions(),
    requestTimeoutMs: config.requestTimeoutMs,
    connections: async scope => [{ id: parseId("mcp_connection", osConnectionId(scope)), namespace: "os" }],
    credentials: {
      resolve: async scope => ({ ok: true, credential: { kind: "bearer", token: credentialForScope?.(scope) ?? osMcpToken } }),
      refresh: async scope => ({ ok: true, credential: { kind: "bearer", token: credentialForScope?.(scope) ?? osMcpToken } }),
    },
    resolveEndpoint: server => {
      if (server.transport !== "streamable_http" || server.endpointRef !== osMcpUrl) throw new Error("Unexpected Pro MCP endpoint");
      return { kind: "streamable_http", url: osMcpUrl };
    },
    policy: { decide: (tool, call) => decideProTool(config, readOnly, tool.definition.ref.name, call?.arguments['tool'], requestsRendering(call?.arguments)) },
    instructions: async (_scope, checkpoint) => promptVersion() === "v2"
      ? promptMessagesV2(checkpoint, config.autonomyLevel, activeModel?.(),
        { enabled: subAgentsEnabled(), followParentModel: followParentByEnv() }).map(message => parseMessage(message))
      : [parseMessage({ id: "viper-pro-instructions", role: "system",
        content: [{ type: "text", text: createProInstructions(config.autonomyLevel, activeModel?.()) }] })],
    // Default for anything a model does not set; each run gets the window of the model it is pinned to (contextForModel).
    context: resolveModelContextBudget("", ""),
    contextForModel: ({ provider, model }) => resolveModelContextBudget(provider ?? "", model),
    onEvent: event => {
      if (event.type === "run_stopped") console.log(JSON.stringify({ event: "pro_run_stopped", status: event.status, reason: event.reason }));
    },
  };
  return options;
}
export function createProHttpOptions(authenticate: EngineHttpOptions["authenticate"], cursorSecret: Uint8Array,
  userMemory = true, publicRoutes: readonly string[] = []): EngineHttpOptions {
  return { authenticate, cursorSecret, userMemory, authorizeServer: async () => false, publicRoutes };
}
