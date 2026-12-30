import { ANALYST_INSTRUCTIONS, ANALYST_TOOLS } from "../analyst/profile.js";
import type { AgentInput } from "./definition.js";

export interface AgentTemplate { readonly id: string; readonly draft: AgentInput }

/** Starting points for the form. An agent made from one is an ordinary agent: every field can be changed afterwards. */
const TEMPLATES: readonly AgentTemplate[] = [{ id: "analyst", draft: {
  name: "Analis Data", instructions: ANALYST_INSTRUCTIONS, ownPrompt: true,
  tools: [...ANALYST_TOOLS], tier: "parent", subAgents: [], openGroups: true,
} }];

export const ANALYST_DRAFT = TEMPLATES[0]!.draft;

/** Only templates whose tools all exist on this server. */
export function agentTemplates(tools: readonly { readonly name: string }[]): readonly AgentTemplate[] {
  const offered = new Set(tools.map(tool => tool.name));
  return TEMPLATES.filter(({ draft }) => draft.tools.every(name => offered.has(name)));
}
