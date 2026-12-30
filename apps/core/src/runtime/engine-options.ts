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
import { ANALYST_INSTRUCTIONS, decideAnalystTool, isAnalystActor } from "../analyst/profile.js";
import { isAgentActor, runsAsAgent, type AgentDefinition, type AgentLookup } from "../custom-agents/definition.js";
import { missingAgentMessages, ownPromptMessages, withAgentRole } from "../custom-agents/prompt.js";
import { agentAllows } from "../custom-agents/tools.js";
export { createProInstructions } from "./instructions.js";
export interface EngineAdaptersOptions {
  readonly config: AppConfig;
  readonly osMcpUrl: string;
  readonly osMcpToken: string;
  readonly credentialForScope?: (scope: TrustedScope) => string;
  readonly activeModel?: () => { readonly provider: string; readonly model: string };
  readonly hub?: McpHub;
  /** Agents built in Settings; an agent account without a definition gets no tools. */
  readonly agents?: AgentLookup;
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
/** Accounts whose whole prompt is fixed: an agent with its own prompt or without settings, and a not adopted analyst. */
function fixedMessages(scope: TrustedScope, agent: AgentDefinition | undefined) {
  if (agent) return agent.ownPrompt ? ownPromptMessages(agent) : undefined;
  if (isAnalystActor(scope.actorId)) return analystMessages();
  return isAgentActor(scope.actorId) ? missingAgentMessages() : undefined;
}
const subAgentPrompt = (agent: AgentDefinition | undefined) =>
  ({ enabled: subAgentsEnabled() && agent?.subAgents.length !== 0, followParentModel: followParentByEnv() });
/** Accounts that never reach external servers: the analyst (fixed list) and agents (ticked list). */
const restricted = (scope: TrustedScope) => isAnalystActor(scope.actorId) || isAgentActor(scope.actorId);
/** Unticked is refused. Ticked analyst tools run without a question, exactly as for the analyst account; others follow the normal policy. */
function agentDecision(allowed: boolean, name: string): "execute" | "reject" | undefined {
  if (!allowed) return "reject";
  return decideAnalystTool(name) === "execute" ? "execute" : undefined;
}
/** An agent (or adopted analyst) has its ticked list, another analyst its fixed one. Undefined: the normal policy decides. */
function lockedDecision(actorId: string, own: boolean, name: string, args: Record<string, unknown> | undefined, agents: AgentLookup | undefined) {
  if (runsAsAgent(actorId, agents)) return agentDecision(own && agentAllows(agents?.get(actorId), name, args), name);
  if (!isAnalystActor(actorId)) return undefined;
  return own ? decideAnalystTool(name) : "reject";
}
/** Routes by connection: the caller's own OS server, or an external server of the hub. */
function toolPolicy(config: AppConfig, hub: EngineAdaptersOptions["hub"], agents?: AgentLookup): NonNullable<ViperEngineOptions["policy"]> {
  const readOnly = buildReadOnlyTools();
  const external = (tool: Parameters<NonNullable<typeof hub>["decide"]>[0]) => hub?.decide(tool) ?? "reject";
  const ownTool = (name: string, args: Record<string, unknown> | undefined) =>
    autoApprovedCheck(config, name, args) || autoApprovedReadOnlyShell(config, name, args) ? "execute"
      : decideProTool(config, readOnly, name, args?.["tool"], requestsRendering(args));
  return { decide: (tool, call) => {
    const { scope, connection } = tool.context, { name } = tool.definition.ref, own = connection.id === osConnectionId(scope);
    const locked = lockedDecision(scope.actorId, own, name, call?.arguments, agents);
    return locked ?? (own ? ownTool(name, call?.arguments) : external(tool));
  } };
}
export function createProEngineAdapters({ config, osMcpUrl, osMcpToken, credentialForScope, activeModel, hub, agents, getTelegramStatus, getProactiveContext }: EngineAdaptersOptions) {
  configureSelfCheck(config.workspaceRoot);
  const local = (scope: TrustedScope) => ({ ok: true as const, credential: { kind: "bearer" as const, token: credentialForScope?.(scope) ?? osMcpToken } });
  const revoked = { ok: false, code: "revoked" } as const;
  const options: Omit<ViperEngineOptions, "model"> = {
    approvalTtlMs: config.approvalTtlMs,
    maxHistoryUserTurns: config.maxChatBubbles,
    limits: config.limits,
    userMemory: config.userMemory, budgetProfiles: config.budgetProfiles, sharedTaskTokenBudget: true, toolDiscovery: config.toolDiscovery,
    ...subAgentEngineOptions(),
    requestTimeoutMs: config.requestTimeoutMs,
    connections: async scope => [{ id: parseId("mcp_connection", osConnectionId(scope)), namespace: "os" },
      ...restricted(scope) ? [] : await hub?.connections(scope) ?? []],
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
    policy: toolPolicy(config, hub, agents),
    instructions: async (_scope, checkpoint) => {
      const agent = agents?.get(_scope.actorId), fixed = fixedMessages(_scope, agent);
      if (fixed) return fixed;
      const [liveTelegram, osInfo, proactive] = await Promise.all([
        getTelegramStatus ? getTelegramStatus(_scope).catch(() => undefined) : Promise.resolve(undefined),
        detectOs().catch(() => undefined),
        getProactiveContext ? getProactiveContext(_scope, checkpoint.history).catch(() => undefined) : Promise.resolve(undefined),
      ]);
      const shellLine = osInfo ? `Shell aktif: ${osInfo.defaultShell} (${osInfo.platform}).` : undefined;
      const runtimeStatus = [shellLine, liveTelegram, proactive].filter((item): item is string => Boolean(item)).join("\n") || undefined;
      // Live status is per-run text: it goes in the second message so the first stays cacheable.
      const messages = promptMessagesV2(checkpoint, config.autonomyLevel, activeModel?.(),
        subAgentPrompt(agent), runtimeStatus).map(message => parseMessage(message));
      return agent ? withAgentRole(messages, agent) : messages;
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
/** No host details, workspace notes or owner context reach an analyst run. */
function analystMessages() {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  return [{ id: "viper-analyst-instructions", text: ANALYST_INSTRUCTIONS }, { id: "viper-analyst-run-context", text: `Today: ${today} (Asia/Jakarta).` }]
    .map(item => parseMessage({ id: item.id, role: "system", content: [{ type: "text", text: item.text }] }));
}
export function createProHttpOptions(authenticate: EngineHttpOptions["authenticate"], cursorSecret: Uint8Array,
  userMemory = true, publicRoutes: readonly string[] = []): EngineHttpOptions {
  return { authenticate, cursorSecret, userMemory, requestBytes: 67_108_864, authorizeServer: async () => false, publicRoutes };
}
