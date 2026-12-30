import { parseMessage, type EngineModel, type Message } from "viper-engine";
import type { AgentDefinition, AgentLookup } from "./definition.js";
import { MEMORY_SEARCH, MEMORY_SUGGEST, runsAsAgent } from "./definition.js";

type Gateway = EngineModel["gateway"];
type ModelRequest = Parameters<Gateway["generate"]>[0];
type Tools = ModelRequest["tools"];

/** Appended to the static first message: per agent it never changes between runs, so the prompt cache still hits. */
export function withAgentRole(messages: readonly Message[], agent: AgentDefinition): Message[] {
  const role = `\nAGENT ROLE (set by the administrator)\nYou are "${agent.name}", an agent built on Viper. This role decides who you are, what you work on and how you answer; where it differs from the general description above, follow the role. The rules above on honesty, evidence, untrusted content and approvals still apply. You have only the tools in your tool list: ignore advice above about tools you do not have, and say so when a request needs one.\n\n${agent.instructions}`;
  return messages.map((message, index) => index === 0 ? { ...message, content: [...message.content, { type: "text" as const, text: role }] } as Message : message);
}

/** The whole prompt of an agent with `ownPrompt`: its instructions and today's date. */
export function ownPromptMessages(agent: AgentDefinition): Message[] {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  return [{ id: "viper-agent-instructions", text: agent.instructions }, { id: "viper-agent-run-context", text: `Today: ${today} (Asia/Jakarta).` }]
    .map(item => parseMessage({ id: item.id, role: "system", content: [{ type: "text", text: item.text }] }));
}

export function missingAgentMessages(): Message[] {
  return [parseMessage({ id: "viper-agent-disabled", role: "system",
    content: [{ type: "text", text: "This agent is disabled or its settings are missing. Tell the user to contact the administrator. Do nothing else." }] })];
}

/**
 * The engine offers its memory tools and every sub-agent profile to every run. An agent sees only what its owner chose.
 * This is a choice, not the security boundary: memory is always the agent's own, a proposal stores nothing, and a
 * sub-agent runs as the agent's own account and never gets a tool the agent lacks.
 */
export function narrowEngineTools(offered: Tools, actorId: string | undefined, agents: AgentLookup | undefined): Tools {
  if (!runsAsAgent(actorId, agents)) return offered;
  const agent = agents?.get(actorId), allowed = new Set(agent?.subAgents ?? []);
  const tools = offered.filter(({ name }) => (name !== MEMORY_SEARCH && name !== MEMORY_SUGGEST) || agent?.tools.includes(name));
  if (allowed.size === 0) return tools.filter(tool => !/^agent_(spawn|wait|status|cancel)$/.test(tool.name));
  return tools.map(tool => tool.name === "agent_spawn" ? spawnTool(tool, allowed) : tool);
}

function spawnTool(tool: Tools[number], allowed: ReadonlySet<string>): Tools[number] {
  const schema = tool.inputSchema as { properties?: { profile?: { enum?: readonly string[] } } };
  const known = schema.properties?.profile?.enum ?? [], kept = known.filter(name => allowed.has(name));
  const description = tool.description?.replace(/Profiles: (.*?)\. Returns immediately/s, (_all, catalog: string) =>
    `Profiles: ${catalog.split("; ").filter(entry => allowed.has(entry.split(":")[0]!)).join("; ")}. Returns immediately`);
  return { ...tool, ...(description === undefined ? {} : { description }),
    inputSchema: { ...schema, properties: { ...schema.properties, profile: { ...schema.properties?.profile, enum: kept } } } } as Tools[number];
}
