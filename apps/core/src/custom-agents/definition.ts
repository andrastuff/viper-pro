import { randomUUID } from "node:crypto";
import { z } from "zod";

/**
 * Agents the owner builds in Settings: role text, ticked tools, model tier, sub-agents and an optional Telegram bot.
 * Every agent is its own account, so its chats, files and bot are separate from the owner's.
 */
const ACTOR = /^agent-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A definition may also adopt an analyst account: same actor, so its chats, files and bot stay. */
const DEFINABLE = /^(agent|analyst)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function newAgentActorId(): string { return `agent-${randomUUID()}`; }
/** Accounts born as agents: without a definition they get nothing. An adopted analyst without one stays an analyst. */
export function isAgentActor(actorId: string | undefined): boolean { return actorId !== undefined && ACTOR.test(actorId); }
/** Every account whose prompt and tools come from the agent rules: agents, and analyst accounts that were adopted. */
export function runsAsAgent(actorId: string | undefined, agents: AgentLookup | undefined): actorId is string {
  return actorId !== undefined && (isAgentActor(actorId) || agents?.get(actorId) !== undefined);
}

const names = (max: number) => z.array(z.string().min(1).max(80)).max(max).transform(list => [...new Set(list)]);
export const agentInput = z.object({
  name: z.string().trim().min(2).max(80),
  /** Added to Viper's base prompt, which stays in place unless `ownPrompt` is set. */
  instructions: z.string().trim().min(10).max(12_000),
  /** The instructions are the whole prompt: no Viper base text, host details, workspace notes or memory notes. */
  ownPrompt: z.boolean().default(false),
  tools: names(300),
  tier: z.enum(["parent", "fast", "balanced", "deep"]),
  /** Names of sub-agent profiles (Agent team) this agent may start; empty = none. */
  subAgents: names(60),
  /** Every member of a group the owner activated may use the bot. */
  openGroups: z.boolean(),
}).strict();
export type AgentInput = z.infer<typeof agentInput>;

const stored = agentInput.extend({ actorId: z.string().regex(DEFINABLE), accountId: z.string().min(1), createdAt: z.string() });
export type AgentDefinition = z.infer<typeof stored>;
export function parseAgent(value: unknown): AgentDefinition | undefined {
  const parsed = stored.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Tools of the engine itself, not of the tool server: ticked like the others. Notes belong to the agent's own account. */
export const MEMORY_SEARCH = "viper_memory_search", MEMORY_SUGGEST = "viper_memory_suggest";
export const MEMORY_CORRECT = "viper_memory_correct", MEMORY_FORGET = "viper_memory_forget";
/** Engine memory tools are opt-in per agent, like any other tool. */
export const MEMORY_TOOL_NAMES: readonly string[] = [MEMORY_SEARCH, MEMORY_SUGGEST, MEMORY_CORRECT, MEMORY_FORGET];
/** Its proposals need someone to accept them, so its bot shows a card for each. */
export function proposesMemories(agent: AgentDefinition | undefined): boolean { return agent?.tools.includes(MEMORY_SUGGEST) ?? false; }

export interface AgentLookup { get(actorId: string): AgentDefinition | undefined }
