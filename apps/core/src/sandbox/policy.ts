/** Mandatory container isolation cannot be bypassed via other native-capable tools. */
export const NATIVE_EXECUTION_TOOLS = new Set(["os_shell_exec", "skill_execute", "os_docker_exec", "os_docker_compose", "os_project_check",
  // Git can run repository-configured filters/fsmonitor/hooks, including during seemingly read-only operations.
  "os_git_status", "os_git_diff", "os_git_checkpoint", "os_git_rollback", "os_git_worktree_create", "os_git_worktree_list", "os_git_worktree_diff", "os_git_worktree_rollback", "os_git_worktree_remove", "browser_screenshot", "browser_record"]);
export function assertExecutionPolicy(name: string, requireDocker = false) {
  if (requireDocker && NATIVE_EXECUTION_TOOLS.has(name)) throw new Error("Docker sandbox requested: native execution disabled by operator policy");
}
