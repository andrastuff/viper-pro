/**
 * Core tools pinned in the model's catalog from the first step (engine tool discovery `pinned`), so Viper never has
 * to search before basic work. Only tools the user is authorized for appear. VIPER_TOOL_PINNED (comma list) replaces it.
 *
 * Measured 2026-11-26 (scripts/eval-prompt.mjs, qwen3.8-flash, 5 tasks): pinning only 9 core tools saved 35% on a
 * greeting but cost 18% more input tokens overall, because tasks then searched for tools first (2 -> 4-5 model calls,
 * each resending the history). Keep the list unless a new A/B says otherwise.
 */
export const CORE_PINNED_TOOLS: readonly string[] = Object.freeze([
  "viper_status", "os_info", "os_system_stats", "sandbox_info", "sandbox_exec",
  "os_file_read", "os_file_write", "os_file_edit", "os_directory_list", "os_grep",
  "python_environment_info", "python_environment_prepare", "python_execute",
  "job_start", "job_status", "job_list", "job_cancel", "skill_list", "progress_read", "progress_update",
  "project_memory_search", "workspace_briefing",
]);

/** Pro default when the env does not choose its own pinned list. */
export function withCorePinned<T extends { readonly pinned: readonly string[] }>(config: T, env: Readonly<Record<string, string | undefined>>): T {
  return env.VIPER_TOOL_PINNED?.trim() ? config : { ...config, pinned: CORE_PINNED_TOOLS };
}
