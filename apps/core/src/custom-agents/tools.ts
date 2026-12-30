import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { OS_REGISTRY } from "../tools/os/index.js";
import { permittedOsTool } from "../workspace/access.js";
import { MEMORY_CORRECT, MEMORY_FORGET, MEMORY_SEARCH, MEMORY_SUGGEST, type AgentDefinition } from "./definition.js";

export interface AgentTool { readonly name: string; readonly description: string; readonly host: boolean; readonly readOnly: boolean }
export type ToolFilter = (name: string, config: { readonly description?: string; readonly annotations?: { readonly readOnlyHint?: boolean } }) => boolean;

export const MEMORY_CHOICES: readonly AgentTool[] = [
  { name: MEMORY_SEARCH, description: "Search the notes saved in this agent's own memory.", host: false, readOnly: true },
  { name: MEMORY_SUGGEST, description: "Propose a note for this agent's memory. Only the bot's controller or the administrator can save it.", host: false, readOnly: true },
  { name: MEMORY_CORRECT, description: "Correct a note saved only for the current conversation (e.g. one group), when a participant asks for the change.", host: false, readOnly: false },
  { name: MEMORY_FORGET, description: "Remove a note saved only for the current conversation (e.g. one group), when a participant asks to forget it.", host: false, readOnly: false },
];

const OS_NAMES = new Set(OS_REGISTRY.map(tool => tool.name));
/** Tools that reach the server itself, not only the agent's own folder. */
export function hostTool(name: string): boolean {
  return (OS_NAMES.has(name) && !permittedOsTool(name, false)) || name.startsWith("evolution_") || name === "self_restart";
}
/** One ticked host tool gives the agent host access; without one it works in its own folder and code runs in Docker. */
export function hostAccess(agent: AgentDefinition | undefined): boolean { return agent?.tools.some(hostTool) ?? false; }

/** Such an agent opens received files in the sandbox by their inbox name, so its bot must save them there. */
export function usesInbox(agent: AgentDefinition | undefined): boolean { return agent?.tools.includes("analyst_attachment") ?? false; }

/** workspace_tool runs another tool, so that one must be ticked too. */
export function agentAllows(agent: AgentDefinition | undefined, name: string, args?: Record<string, unknown>): boolean {
  if (!agent?.tools.includes(name)) return false;
  return name !== "workspace_tool" || (typeof args?.["tool"] === "string" && agent.tools.includes(args["tool"]));
}

/** Tools the filter refuses are never registered, so they can be neither listed nor called. */
export function filterTools(server: McpServer, allowed: ToolFilter): void {
  const register = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  const filtered = (name: string, config: Parameters<ToolFilter>[1], handler: unknown) =>
    allowed(name, config) ? register(name, config, handler) : undefined;
  server.registerTool = filtered as unknown as McpServer["registerTool"];
}

/** Fills `found` while a server is built; the server itself stays empty. */
export function toolCollector(found: AgentTool[]): ToolFilter {
  return (name, config) => {
    found.push({ name, description: (config.description ?? "").slice(0, 300), host: hostTool(name), readOnly: config.annotations?.readOnlyHint === true });
    return false;
  };
}
