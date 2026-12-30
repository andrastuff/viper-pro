import path from "node:path";
import { scopeFromAuthenticatedIdentity, type TrustedScope } from "viper-engine";
import type { AnalystInboxes } from "../analyst/inbox.js";
import type { AuthStore } from "../auth/store.js";
import type { SupervisorDeps } from "../channels/telegram/supervisor.js";
import type { InheritedModel } from "../models/user-selection.js";
import type { WorkspaceResourcesPool } from "../workspace/resources.js";
import { proposesMemories, runsAsAgent } from "./definition.js";
import type { AgentRegistry } from "./registry.js";
import { hostAccess, usesInbox } from "./tools.js";

export function accountScope(actorId: string): TrustedScope { return scopeFromAuthenticatedIdentity({ actorId, appId: "viper-pro" } as Parameters<typeof scopeFromAuthenticatedIdentity>[0]); }

/** Undefined for ordinary accounts; an agent without a definition never gets host access. */
export function agentHostAccess(agents: AgentRegistry) {
  return (actorId: string): boolean | undefined => runsAsAgent(actorId, agents) ? hostAccess(agents.get(actorId)) : undefined;
}

/** An agent without a model of its own uses the owner's current model, moved to the agent's tier. */
export function agentModel(agents: AgentRegistry, accounts: Pick<AuthStore, "cachedOwnerActor">) {
  return (scope: TrustedScope): InheritedModel | undefined => {
    const agent = agents.get(scope.actorId), owner = accounts.cachedOwnerActor();
    return agent && owner ? { scope: accountScope(owner), tier: agent.tier } : undefined;
  };
}

/** Files sent to an agent's bot land in the agent's own inbox (sandbox tools) or workspace, never in the owner's. */
export function agentAudience(agents: AgentRegistry, accounts: Pick<AuthStore, "byId">, workspaces: Pick<WorkspaceResourcesPool, "resolve">,
  inboxes: AnalystInboxes): NonNullable<SupervisorDeps["agent"]> {
  return async accountId => {
    const actorId = (await accounts.byId(accountId))?.actorId;
    if (!runsAsAgent(actorId, agents)) return undefined;
    const agent = agents.get(actorId);
    const rules = { ...(agent?.openGroups ? { openGroups: true as const } : {}), ...(proposesMemories(agent) ? { memoryCards: true as const } : {}) };
    if (usesInbox(agent)) return { ...rules, inbox: inboxes.of(actorId) };
    const { workspaceRoot } = await workspaces.resolve(accountScope(actorId));
    return { ...rules, inboundDir: path.join(workspaceRoot, "input") };
  };
}
