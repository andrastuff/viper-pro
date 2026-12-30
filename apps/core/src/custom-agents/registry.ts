import type { AuthStore } from "../auth/store.js";
import { parseAgent, type AgentDefinition, type AgentLookup } from "./definition.js";

const PREFIX = "agent.definition.";
type Store = Pick<AuthStore, "settingsWithPrefix" | "saveSetting" | "deleteSetting">;

/**
 * Definitions in viper_pro.settings, kept in memory because tool policy is decided synchronously. A missing or broken
 * definition is `undefined`, and every reader then gives the agent no tools at all.
 */
export class AgentRegistry implements AgentLookup {
  private readonly agents = new Map<string, AgentDefinition>();
  constructor(private readonly store: Store) {}

  async load(): Promise<void> {
    this.agents.clear();
    for (const raw of await this.store.settingsWithPrefix(PREFIX)) {
      const agent = parseAgent(json(raw));
      if (agent) this.agents.set(agent.actorId, agent);
      else console.warn(JSON.stringify({ event: "viper_agent_definition_invalid" }));
    }
  }
  get(actorId: string): AgentDefinition | undefined { return this.agents.get(actorId); }
  byAccount(accountId: string): AgentDefinition | undefined { return this.list().find(agent => agent.accountId === accountId); }
  list(): AgentDefinition[] { return [...this.agents.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)); }

  async save(agent: AgentDefinition): Promise<void> {
    await this.store.saveSetting(PREFIX + agent.actorId, JSON.stringify(agent));
    this.agents.set(agent.actorId, agent);
  }
  /** Tools stop at once, before the row is gone. */
  async remove(actorId: string): Promise<void> {
    this.agents.delete(actorId);
    await this.store.deleteSetting(PREFIX + actorId);
  }
}

function json(text: string): unknown { try { return JSON.parse(text); } catch { return undefined; } }
