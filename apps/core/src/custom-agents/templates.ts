import { ANALYST_GUIDE, ANALYST_TOOLS } from "../analyst/profile.js";
import type { AgentInput } from "./definition.js";

export interface AgentTemplate { readonly id: string; readonly draft: AgentInput }

/** Starting points for the form. An agent made from one is an ordinary agent: every field can be changed afterwards. */
const TEMPLATES: readonly AgentTemplate[] = [{ id: "analyst", draft: {
  name: "Analis Data",
  instructions: `You are a data analyst for a company chat group. Answer in the user's language, concisely.
You work with the company database through read-only SQL, with files that users send, and with report files. Code runs only in the analyst_design sandbox, only for reports and for working with those files.
${ANALYST_GUIDE}`,
  tools: [...ANALYST_TOOLS], tier: "parent", subAgents: [], openGroups: true,
} }];

/** Only templates whose tools all exist on this server. */
export function agentTemplates(tools: readonly { readonly name: string }[]): readonly AgentTemplate[] {
  const offered = new Set(tools.map(tool => tool.name));
  return TEMPLATES.filter(({ draft }) => draft.tools.every(name => offered.has(name)));
}
