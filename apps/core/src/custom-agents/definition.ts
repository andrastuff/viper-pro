import { randomUUID } from "node:crypto";
import { z } from "zod";

/**
 * Agents the owner builds in Settings: role text, ticked tools, model tier, sub-agents and an optional Telegram bot.
 * Every agent is its own account, so its chats, files and bot are separate from the owner's.
 */
const ACTOR = /^agent-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function newAgentActorId(): string { return `agent-${randomUUID()}`; }
export function isAgentActor(actorId: string | undefined): boolean { return actorId !== undefined && ACTOR.test(actorId); }

const names = (max: number) => z.array(z.string().min(1).max(80)).max(max).transform(list => [...new Set(list)]);
export const agentInput = z.object({
  name: z.string().trim().min(2).max(80),
  /** Added to Viper's base prompt, which stays in place. */
  instructions: z.string().trim().min(10).max(12_000),
  tools: names(300),
  tier: z.enum(["parent", "fast", "balanced", "deep"]),
  /** Names of sub-agent profiles (Agent team) this agent may start; empty = none. */
  subAgents: names(60),
  /** Every member of a group the owner activated may use the bot. */
  openGroups: z.boolean(),
}).strict();
export type AgentInput = z.infer<typeof agentInput>;

const stored = agentInput.extend({ actorId: z.string().regex(ACTOR), accountId: z.string().min(1), createdAt: z.string() });
export type AgentDefinition = z.infer<typeof stored>;
export function parseAgent(value: unknown): AgentDefinition | undefined {
  const parsed = stored.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export interface AgentLookup { get(actorId: string): AgentDefinition | undefined }
