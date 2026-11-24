import { AGENT_PROFILES } from "./profiles.js";
import { pickTierModel, type TierProvider } from "./tiers.js";

interface Queryable { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }> }
type Pinned = { readonly provider: string; readonly model: string };
type Resolve<B> = (pinned?: Pinned, runId?: string) => B | Promise<B>;

/**
 * Sub-agent model choice (PLAN-SUBAGENTS §8). A child run's first delivery has no pinned model: take the parent's
 * model, then resolve the profile's tier from the providers the account can call. The engine pins the result, so a
 * resumed child keeps it. Root runs and resumed runs pass through unchanged.
 */
export function agentRunModel<B>(db: Queryable, resolve: Resolve<B & Pinned>, providers: () => readonly TierProvider[],
  allowOtherProviders = false): Resolve<B & Pinned> {
  return async (pinned, runId) => {
    if (pinned || !runId) return resolve(pinned, runId);
    const row = (await db.query("SELECT parent_run_id, agent_profile FROM viper_engine.runs WHERE id = $1", [runId])).rows[0] as
      { parent_run_id?: string | null; agent_profile?: string | null } | undefined;
    if (!row?.parent_run_id) return resolve(undefined, runId);
    const parent = await resolve(undefined, row.parent_run_id);
    const tier = AGENT_PROFILES.find(profile => profile.name === row.agent_profile)?.tier ?? "parent";
    const choice = pickTierModel({ tier, parent: { provider: parent.provider, model: parent.model }, providers: providers(), allowOtherProviders });
    return choice.via === "parent" ? parent : resolve({ provider: choice.provider, model: choice.model });
  };
}

/** Engine option; off unless VIPER_SUB_AGENTS=on until the sub-agent UI ships (PLAN-SUBAGENTS P1). */
export function subAgentEngineOptions(env: NodeJS.ProcessEnv = process.env) {
  if (env.VIPER_SUB_AGENTS?.trim().toLowerCase() !== "on") return {};
  return { subAgents: { profiles: AGENT_PROFILES.map(({ name, description, instructions, tools }) =>
    ({ name, description, instructions, ...(tools ? { tools } : {}) })) } };
}
