import type { AgentTier } from "./tiers.js";

/**
 * Built-in sub-agent profiles (PLAN-SUBAGENTS §6.2). `tools` narrows the parent's tools by name; the engine never lets a
 * profile add a tool, and an approval-gated tool (shell) still asks the user. Read-only profiles are the P1 scope.
 * Light profiles use a cheaper tier of the parent's provider; VIPER_SUB_AGENT_MODEL=parent makes every sub-agent use the
 * parent's model instead (agents/run-model.ts).
 */
export interface ProAgentProfile {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly tier: AgentTier | "parent";
  readonly tools?: readonly string[];
  /** Changes files: the engine runs at most one writer per task at a time. */
  readonly writes?: boolean;
}

// No git tools: git may run repository-configured filters and hooks, so every git call asks for approval
// (sandbox/policy.ts). A read-only sub-agent that needed approval for each look would stall; the parent passes diffs.
const READ = ["os_file_read", "os_directory_list", "os_grep", "os_code_outline", "os_info"];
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
    instructions: "You are a code reviewer. Review the files (or the diff given in the task). Report concrete problems (bugs, security, "
      + "missing tests) with file:line and why they matter. No style nits." },
  { name: "implementer", tier: "parent", writes: true,
    tools: [...READ, "os_file_write", "os_file_edit", "os_project_check", "os_shell_exec", "os_git_checkpoint"],
    description: "makes one focused code or file change and verifies it; only one runs at a time",
    instructions: "Make only the change the task asks for. In a git repository create a checkpoint (os_git_checkpoint) before editing. "
      + "Verify with the project's checks. Report every changed file and what you verified; never claim untested results." },
  { name: "general", tier: "parent", tools: READ,
    description: "handles independent read-only tasks that do not fit a specialist profile",
    instructions: "Investigate independently and report your findings. Do not modify files or execute commands." },
]);
