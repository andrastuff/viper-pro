import { subAgentEngineOptions } from "../agents/run-model.js";
import { configureSelfCheck } from "./self-check/gate.js";
import type { ApprovalView, EngineHttpOptions, ViperEngineOptions, TrustedScope, RunCheckpoint } from "viper-engine";
import { parseId, parseMessage } from "viper-engine";
import type { AppConfig } from "../config/env.js";
import { osConnectionId } from "./connection-scope.js";
import { OS_TOOLS_DEFINITIONS } from "../tools/os/index.js";
import { detectOs } from "../tools/os/detector.js";
import { promptMessagesV2 } from "./instructions-v2.js";
import { followParentByEnv, subAgentsEnabled } from "../agents/run-model.js";
import { autoApprovedCheck, decideProTool, requestsRendering } from "./tool-policy.js";
import { autoApprovedReadOnlyShell } from "./readonly-shell.js";
import { riskyApproval } from "./risky-approval.js";
import type { McpHub } from "../integrations/mcp/hub.js";
import { MEMORY_READ_TOOLS } from "../memory/schema.js";
import { LEARNING_READ_TOOLS } from "../learning/mcp.js";
import { resolveModelContextBudget } from "../models/context-window.js";
import { reuseWarmContext } from "../models/prompt-cache-reuse.js";
export { createProInstructions } from "./instructions.js";
export interface EngineAdaptersOptions {
  readonly config: AppConfig;
  readonly osMcpUrl: string;
  readonly osMcpToken: string;
  readonly credentialForScope?: (scope: TrustedScope) => string;
  readonly activeModel?: () => { readonly provider: string; readonly model: string };
  readonly hub?: McpHub;
  /** Live Telegram connection status for this user, added to the per-run part of the prompt. */
  readonly getTelegramStatus?: (scope?: TrustedScope) => Promise<string | undefined>;
  /** Proactive workspace briefing, relevant pitfalls, and procedures injected into per-run context. */
  readonly getProactiveContext?: (scope: TrustedScope, history: RunCheckpoint["history"]) => Promise<string | undefined>;
}
function buildReadOnlyTools(): Set<string> {
  const readOnly = new Set(OS_TOOLS_DEFINITIONS.filter(tool => tool.annotations?.readOnlyHint).map(tool => tool.name));
  for (const name of ["skill_list", "skill_read", "viper_status", "os_mcp_reload", "python_environment_info",
    "job_status", "job_list", "os_git_worktree_verify", "self_check_list", "telegram_channel_status", "email_status",
    "procedure_search", "procedure_read", "procedure_proposals", "procedure_outcome", "procedure_runs", "procedure_proposal_read",
    "workspace_list", "progress_read", "progress_list", "evolution_list", "evolution_read", "evolution_triage",
    "conversation_recent", "conversation_search", "conversation_read", ...MEMORY_READ_TOOLS, ...LEARNING_READ_TOOLS]) {
    readOnly.add(name);
  }
  return readOnly;
}
export function createProEngineAdapters({ config, osMcpUrl, osMcpToken, credentialForScope, activeModel, hub, getTelegramStatus, getProactiveContext }: EngineAdaptersOptions) {
  configureSelfCheck(config.workspaceRoot);
  const readOnly = buildReadOnlyTools();
  const local = (scope: TrustedScope) => ({ ok: true as const, credential: { kind: "bearer" as const, token: credentialForScope?.(scope) ?? osMcpToken } });
  const revoked = { ok: false, code: "revoked" } as const;
  const options: Omit<ViperEngineOptions, "model"> = {
    approvalTtlMs: config.approvalTtlMs,
    maxHistoryUserTurns: config.maxChatBubbles,
    limits: config.limits,
    userMemory: config.userMemory, budgetProfiles: config.budgetProfiles, sharedTaskTokenBudget: true, toolDiscovery: config.toolDiscovery,
    ...subAgentEngineOptions(),
    requestTimeoutMs: config.requestTimeoutMs,
    connections: async scope => [{ id: parseId("mcp_connection", osConnectionId(scope)), namespace: "os" }, ...await hub?.connections(scope) ?? []],
    credentials: {
      resolve: async (scope, connection) => connection.id === osConnectionId(scope) ? local(scope) : hub?.credential(scope, connection) ?? revoked,
      refresh: async (scope, connection, rejected) => connection.id === osConnectionId(scope) ? local(scope)
        : hub?.credential(scope, connection, rejected.kind === "bearer" ? rejected.token : undefined) ?? revoked,
    },
    resolveEndpoint: server => {
      const url = server.endpointRef === osMcpUrl ? osMcpUrl : hub?.endpoint(server.endpointRef);
      if (server.transport !== "streamable_http" || !url) throw new Error("Unexpected Pro MCP endpoint");
      return { kind: "streamable_http", url, ...(url === osMcpUrl ? { forwardRunId: true } : {}) };
    },
    policy: { decide: (tool, call) => tool.context.connection.id === osConnectionId(tool.context.scope)
      ? (autoApprovedCheck(config, tool.definition.ref.name, call?.arguments) || autoApprovedReadOnlyShell(config, tool.definition.ref.name, call?.arguments) ? "execute"
        : decideProTool(config, readOnly, tool.definition.ref.name, call?.arguments['tool'], requestsRendering(call?.arguments)))
      : hub?.decide(tool) ?? "reject" },
    instructions: async (_scope, checkpoint) => {
      const [liveTelegram, osInfo, proactive] = await Promise.all([
        getTelegramStatus ? getTelegramStatus(_scope).catch(() => undefined) : Promise.resolve(undefined),
        detectOs().catch(() => undefined),
        getProactiveContext ? getProactiveContext(_scope, checkpoint.history).catch(() => undefined) : Promise.resolve(undefined),
      ]);
      const shellLine = osInfo ? `Shell aktif: ${osInfo.defaultShell} (${osInfo.platform}).` : undefined;
      const runtimeStatus = [shellLine, liveTelegram, proactive].filter((item): item is string => Boolean(item)).join("\n") || undefined;
      // Live status is per-run text: it goes in the second message so the first stays cacheable.
      return promptMessagesV2(checkpoint, config.autonomyLevel, activeModel?.(),
        { enabled: subAgentsEnabled(), followParentModel: followParentByEnv() }, runtimeStatus).map(message => parseMessage(message));
    },
    // Default for anything a model does not set; each run gets the window of the model it is pinned to (contextForModel).
    context: { ...resolveModelContextBudget("", ""), ...(config.conversationHistory ? { inheritedHistoryTokens: 20_000 } : {}) },
    contextForModel: ({ provider, model }) => ({ ...resolveModelContextBudget(provider ?? "", model),
      ...(config.conversationHistory ? { inheritedHistoryTokens: 20_000 } : {}) }),
    inheritContext: reuseWarmContext,
    // Cut off mid-call: deletes, sends, deploys and external tools still stop the run; ordinary commands go on.
    continueAfterUnknown: (tool, args) => !riskyApproval({ arguments: args, proposal: { tool } } as unknown as ApprovalView),
    onEvent: event => {
      if (event.type === "model_call_started" && event.contextCheckpoint?.report.toolRecall) {
        const { report } = event.contextCheckpoint;
        console.log(JSON.stringify({ event: "viper_context_recall", modelCallId: event.modelCallId,
          ...report.toolRecall, beforeTokens: report.beforeTokens, afterTokens: report.afterTokens }));
      }
      if (event.type === "run_stopped") {
        const failure = "modelFailure" in event ? (event as { modelFailure?: unknown }).modelFailure : undefined;
        console.log(JSON.stringify({ event: "pro_run_stopped", status: event.status, reason: event.reason, ...(failure ? { failure } : {}) }));
      }
    },
  };
  return options;
}
export function createProHttpOptions(authenticate: EngineHttpOptions["authenticate"], cursorSecret: Uint8Array,
  userMemory = true, publicRoutes: readonly string[] = []): EngineHttpOptions {
  return { authenticate, cursorSecret, userMemory, requestBytes: 67_108_864, authorizeServer: async () => false, publicRoutes };
}
