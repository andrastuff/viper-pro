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
  /** Changes files: shared writers are serialized unless `isolated: true` (worktree-per-agent). */
  readonly writes?: boolean;
  readonly isolated?: boolean;
  /** Nested delegation bounds: maxDepth (capped at MAX_DELEGATION_DEPTH) and whether this profile may spawn children. */
  readonly canDelegate?: boolean;
  readonly maxDepth?: number;
}

// No git tools: git may run repository-configured filters and hooks, so every git call asks for approval
// (sandbox/policy.ts). A read-only sub-agent that needed approval for each look would stall; the parent passes diffs.
const READ = ["os_file_read", "os_directory_list", "os_grep", "os_code_outline", "os_info", "os_repo_map", "os_code_navigate"];
const WEB = ["web_search", "web_read_document", "browser_fetch", "browser_extract"];

/**
 * Shared report contract. An agent_wait report stays in the parent's context for every later call (measured on
 * engine.db 2026-12-05: p95 6k, max 14k chars, carried ~180 calls), so reports lead with the verdict and stay short.
 * Soft limit only: evidence a verifier or reviewer needs is never cut; the parent can read the full sub-run through
 * conversation_read when it needs raw output.
 */
export const REPORT_CONTRACT = "Report format: start with a one-line verdict or answer, then at most 10 findings as short bullets with "
  + "evidence (file:line, command + exit code, URL). Keep the whole report under about 4000 characters; never paste whole files, "
  + "full logs or long command output: quote only the decisive lines and name where the rest is. List anything you could not verify.";

const withContract = (profile: ProAgentProfile): ProAgentProfile => ({ ...profile, instructions: `${profile.instructions} ${REPORT_CONTRACT}` });

export const AGENT_PROFILES: readonly ProAgentProfile[] = Object.freeze(([] as ProAgentProfile[]).concat([
  { name: "explorer", tier: "fast", tools: [...READ, ...WEB],
    description: "reads code, files and the web to find facts; never changes anything",
    instructions: "You are a read-only explorer. Find the facts the task asks for and cite them (file:line, URL). Never modify files." },
  { name: "tester", tier: "fast", tools: [...READ, "os_project_check", "os_shell_exec"],
    description: "runs the project's checks and tests and reports failures with evidence",
    instructions: "You run checks and tests. Do not edit source files. Report each failure with the command, the error and the likely cause." },
  { name: "verifier", tier: "fast",
    tools: [...READ, "os_project_check", "os_git_worktree_list", "os_git_worktree_diff", "os_git_worktree_verify"],
    description: "auto-verifies worktrees and edits (typecheck, tests, lint, diff safety) and returns pass/fail verdicts",
    instructions: "You are an independent Auto-Verifier. Run os_git_worktree_verify or os_project_check on the target worktree/path, inspect os_git_worktree_diff for unintended edits, and report a strict PASS/FAIL verdict with file:line evidence." },
  { name: "reviewer", tier: "balanced", tools: READ,
    description: "reviews a change or a piece of code for bugs, risks and missing tests",
    instructions: "You are a code reviewer. Review the files (or the diff given in the task). Report concrete problems (bugs, security, "
      + "missing tests) with file:line and why they matter. No style nits." },
  { name: "worktree_worker", tier: "parent", writes: true, isolated: true,
    tools: [...READ, "os_file_write", "os_file_edit", "os_project_check", "os_shell_exec", "os_git_worktree_create", "os_git_worktree_diff", "os_git_worktree_verify"],
    description: "parallel isolated writer: creates its own git worktree, edits only inside worktree.path, and auto-verifies before reporting",
    instructions: "First call os_git_worktree_create with a short label, then work strictly inside the returned worktree path (never modify the main workspace). "
      + "After edits, run os_git_worktree_verify on your worktreeId and report { worktreeId, verified, filesChanged, summary }." },
  { name: "implementer", tier: "parent", writes: true,
    tools: [...READ, "os_file_write", "os_file_edit", "os_project_check", "os_shell_exec", "os_git_checkpoint"],
    description: "makes one focused code or file change and verifies it; only one runs at a time",
    instructions: "Make only the change the task asks for. In a git repository create a checkpoint (os_git_checkpoint) before editing. "
      + "Verify with the project's checks. Report every changed file and what you verified; never claim untested results." },
  { name: "general", tier: "parent", tools: READ,
    description: "handles independent read-only tasks that do not fit a specialist profile",
    instructions: "Investigate independently and report your findings. Do not modify files or execute commands." },
]).map(withContract));
