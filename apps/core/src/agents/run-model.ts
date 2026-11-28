import { allProfiles } from "./all-profiles.js";
import { pickTierModel, type AgentTier, type TierProvider } from "./tiers.js";

const TIERS: readonly AgentTier[] = ["fast", "balanced", "deep"];

interface Queryable { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }> }
type Pinned = { readonly provider: string; readonly model: string };
type Resolve<B> = (pinned?: Pinned, runId?: string) => B | Promise<B>;

/**
 * Sub-agent model choice (PLAN-SUBAGENTS §8). A child run's first delivery has no pinned model: take the parent's
 * model, then resolve the profile's tier from the providers the account can call (a light task on Opus gets Haiku).
 * VIPER_SUB_AGENT_MODEL=parent keeps every sub-agent on the parent's model instead. The engine pins the result, so a
 * resumed child keeps it. Root runs and resumed runs pass through unchanged.
 */
export function agentRunModel<B>(db: Queryable, resolve: Resolve<B & Pinned>, providers: () => readonly TierProvider[],
  allowOtherProviders = false, followParentModel = followParentByEnv()): Resolve<B & Pinned> {
  return async (pinned, runId) => {
    if (pinned || !runId) return resolve(pinned, runId);
    const row = (await db.query(`SELECT r.parent_run_id, r.agent_profile, l.metadata FROM viper_engine.runs r
      LEFT JOIN viper_engine.run_links l ON l.to_run_id = r.id AND l.kind = 'spawned' WHERE r.id = $1`, [runId])).rows[0] as
      { parent_run_id?: string | null; agent_profile?: string | null; metadata?: unknown } | undefined;
    if (!row?.parent_run_id) return resolve(undefined, runId);
    const parent = await resolve(undefined, row.parent_run_id);
    if (followParentModel) return parent;
    const tier = childTier(allProfiles().find(profile => profile.name === row.agent_profile)?.tier ?? "parent", requestedTier(row.metadata));
    const choice = pickTierModel({ tier, parent: { provider: parent.provider, model: parent.model }, providers: providers(), allowOtherProviders });
    return choice.via === "parent" ? parent : resolve({ provider: choice.provider, model: choice.model });
  };
}

/** VIPER_SUB_AGENT_MODEL=parent: every sub-agent uses the parent's model (simplest cost picture, no tier routing). */
export function followParentByEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VIPER_SUB_AGENT_MODEL?.trim().toLowerCase() === "parent";
}

/** The tier the parent asked for in agent_spawn (link metadata; JSON text on SQLite). */
function requestedTier(metadata: unknown): AgentTier | undefined {
  const value = typeof metadata === "string" ? safeJson(metadata) : metadata;
  const tier = value && typeof value === "object" ? (value as { tier?: unknown }).tier : undefined;
  return TIERS.find(item => item === tier);
}
function safeJson(text: string): unknown { try { return JSON.parse(text); } catch { return undefined; } }

/** A request can raise the profile's tier (escalation after a failure), never lower it (PLAN-SUBAGENTS §8). */
export function childTier(profile: AgentTier | "parent", requested?: AgentTier): AgentTier | "parent" {
  if (requested === undefined) return profile;
  if (profile === "parent") return requested === "deep" ? "deep" : "parent";
  return TIERS.indexOf(requested) > TIERS.indexOf(profile) ? requested : profile;
}

/** Engine option; off unless VIPER_SUB_AGENTS=on until the sub-agent UI ships (PLAN-SUBAGENTS P1). */
export function subAgentsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VIPER_SUB_AGENTS?.trim().toLowerCase() === "on";
}

export function subAgentEngineOptions(env: NodeJS.ProcessEnv = process.env) {
  if (!subAgentsEnabled(env)) return {};
  // A function: the engine reads it per delivery, so profiles edited in settings apply without a restart.
  return { subAgents: { profiles: () => allProfiles().map(({ name, description, instructions, tools, writes, isolated }) =>
    ({ name, description, instructions, ...(tools ? { tools } : {}), ...(writes ? { writes } : {}), ...(isolated ? { isolated } : {}) })) } };
}
