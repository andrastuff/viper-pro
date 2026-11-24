import type { AgentTier } from "./tiers.js";

/**
 * Built-in sub-agent profiles (PLAN-SUBAGENTS §6.2). `tools` narrows the parent's tools by name; the engine never lets a
 * profile add a tool, and an approval-gated tool (shell) still asks the user. Read-only profiles are the P1 scope.
 */
export interface ProAgentProfile {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly tier: AgentTier | "parent";
  readonly tools?: readonly string[];
}

const READ = ["os_file_read", "os_directory_list", "os_grep", "os_code_outline", "os_info", "os_git_status", "os_git_diff"];
const WEB = ["web_search", "web_read_document", "browser_fetch", "browser_extract"];

export const AGENT_PROFILES: readonly ProAgentProfile[] = Object.freeze([
  { name: "explorer", tier: "fast", tools: [...READ, ...WEB],
    description: "reads code, files and the web to find facts; never changes anything",
    instructions: "You are a read-only explorer. Find the facts the task asks for and cite them (file:line, URL). Never modify files." },
  { name: "tester", tier: "fast", tools: [...READ, "os_project_check", "os_shell_exec"],
    description: "runs the project's checks and tests and reports failures with evidence",
    instructions: "You run checks and tests. Do not edit source files. Report each failure with the command, the error and the likely cause." },
  { name: "reviewer", tier: "balanced", tools: READ,
    description: "reviews a change or a piece of code for bugs, risks and missing tests",
    instructions: "You are a code reviewer. Report concrete problems (bugs, security, missing tests) with file:line and why they matter. No style nits." },
  { name: "general", tier: "parent",
    description: "anything else that can be done independently, with the same tools as you",
    instructions: "Work independently on the task. Keep changes to what the task asks for." },
]);
