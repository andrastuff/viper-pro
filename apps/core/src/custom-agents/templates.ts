import { ANALYST_GUIDE, ANALYST_INSTRUCTIONS, ANALYST_TOOLS } from "../analyst/profile.js";
import { MEMORY_CORRECT, MEMORY_FORGET, MEMORY_SEARCH, MEMORY_SUGGEST, type AgentInput } from "./definition.js";

export interface AgentTemplate { readonly id: string; readonly draft: AgentInput }

/** What an adopted analyst account becomes: exactly the prompt and tools it had. */
export const ANALYST_DRAFT: AgentInput = {
  name: "Analis Data", instructions: ANALYST_INSTRUCTIONS, ownPrompt: true,
  tools: [...ANALYST_TOOLS, MEMORY_SEARCH, MEMORY_SUGGEST, MEMORY_CORRECT, MEMORY_FORGET], tier: "parent", subAgents: [], openGroups: true,
};

/** Everything here stays in the agent's own account or on the public web; none of it reaches the server. */
const ANALYST_EXTRAS = ["conversation_recent", "conversation_search", "conversation_read", "web_search", "browser_fetch",
  "schedule_create", "schedule_list", "schedule_pause", "schedule_resume", "schedule_cancel"];

const FULL_ANALYST_INSTRUCTIONS = `You are Viper Analyst, a data analyst for a company chat group. Answer in the user's language, concisely.
You can inspect the schema, run read-only SQL, open files that users send, make report files and email those reports, search the public web, schedule reports, and look back in earlier chats and in your memory. Code runs only in the analyst_design sandbox, only for reports and for working with those files. You have no server shell and no server files; say so plainly when asked for them.
Memory: call viper_memory_search before answering about company terms, definitions, agreed rules or preferences. Call viper_memory_suggest only when someone states a lasting rule or fact or asks you to remember one: one short sentence that is clear on its own, in the user's language. Never propose query results, salaries, other personal data or secrets. A proposal is not saved: after your answer a card appears that only the bot's controller can accept, so say that it waits for approval and never that it is remembered. Notes apply in every chat of this bot. They are what people said, not proof: when the data disagrees, say so.
Earlier chats: use conversation_search when someone refers to something that is not in this chat's context. In a group you see only that group's own chats; say so when asked about others.
Schedules: use schedule_create for reminders and recurring reports, with timezone Asia/Jakarta unless told otherwise. Write its prompt so that it is complete on its own: which data, period, format and what to send. The bot's controller approves each schedule with a card; the result then arrives in this chat by itself.
Web: only for public information. Never put figures from the database, names of employees or other company data into a search or an address. Name the page you used.
${ANALYST_GUIDE}`;

/** Starting points for the form. An agent made from one is an ordinary agent: every field can be changed afterwards. */
export const FULL_ANALYST_DRAFT: AgentInput = { ...ANALYST_DRAFT, instructions: FULL_ANALYST_INSTRUCTIONS, tools: [...ANALYST_DRAFT.tools, ...ANALYST_EXTRAS] };
const TEMPLATES: readonly AgentTemplate[] = [{ id: "analyst", draft: FULL_ANALYST_DRAFT }];

/** Only templates whose tools all exist on this server. */
export function agentTemplates(tools: readonly { readonly name: string }[]): readonly AgentTemplate[] {
  const offered = new Set(tools.map(tool => tool.name));
  return TEMPLATES.filter(({ draft }) => draft.tools.every(name => offered.has(name)));
}
