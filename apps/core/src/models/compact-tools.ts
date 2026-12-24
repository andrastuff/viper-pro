import type { CompactToolsOptions } from "viper-engine";

/**
 * DashScope models (Qwen, DeepSeek, GLM) have no native tool search, so all ~53 schemas were paid on every call. These tools keep
 * their full schema; the others are listed as one-line signatures behind `viper__call_tool` (engine adapters/models/openai/compact-tools.ts).
 *
 * Chosen from use, not by feel: tool_calls of 1549 DashScope runs / 30 days (2026-12-24), every tool used by >= 3.5% of runs,
 * plus the engine tools with long rules for the model (asking the user, starting and awaiting sub-agents).
 */
export const DASHSCOPE_EAGER_TOOLS: readonly string[] = Object.freeze([
  "os_grep", "os_directory_list", "os_shell_exec", "os_file_read", // 36-52%
  "progress_update", "os_file_write", "os_info", "python_execute", "os_file_edit", // 7-17%
  "os_project_check", "artifact_publish", "progress_read", "job_status", "os_git_status", "job_start", "python_environment_info", // 3.7-4.9%
  "viper_ask_user", "agent_spawn", "agent_wait",
]);

/** ON by default for DashScope; VIPER_COMPACT_TOOLS=0/false/off/no sends every schema in full again. */
export function compactToolsFor(provider: string | undefined, env: NodeJS.ProcessEnv = process.env): CompactToolsOptions | undefined {
  if (provider !== "qwen" || /^(0|false|off|no)$/i.test(env.VIPER_COMPACT_TOOLS?.trim() ?? "")) return undefined;
  return { eagerNames: DASHSCOPE_EAGER_TOOLS };
}
