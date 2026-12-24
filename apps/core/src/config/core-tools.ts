/**
 * Core tools pinned in the model's catalog from the first step (engine tool discovery `pinned`), so Viper never has
 * to search before basic work. Only tools the user is authorized for appear. VIPER_TOOL_PINNED (comma list) replaces it.
 *
 * Measured 2026-11-26 (scripts/eval-prompt.mjs, qwen3.8-flash, 5 tasks): pinning only 9 core tools saved 35% on a
 * greeting but cost 18% more input tokens overall, because tasks then searched for tools first (2 -> 4-5 model calls,
 * each resending the history). Keep the list unless a new A/B says otherwise.
 *
 * Measured 2026-12-22 (DeepSeek, 14 tasks x3 + 12 coverage runs per side): trimming to 21 pins saved 7-9% on the 14 tasks (inside the
 * 115-150k noise band) and every extra `partial` came from the model's own failing shell side-commands, not from a cache break
 * (0 breaks). Not proven, so the list stays. Re-test only with a bigger n; the real lever found was shell exit semantics (shell-exit.ts).
 *
 * Measured 2026-11-26 on Claude runs (viper_usage topTools, 215 runs / 3 days): the first call of a tool that is NOT pinned loads it,
 * the model's tool list changes, and the provider's prompt cache for the whole conversation is thrown away (run e6b84cdf: toolsChanged
 * with cacheRead 0, ~311k tokens rewritten, twice in a row). At a 300k context that costs far more than the schemas of a few extra
 * pinned tools, which sit in the cached prefix. So the second group below is every tool that was NOT pinned yet and was used by >= 2%
 * of runs. Re-derive it with viper_usage topTools rather than adding tools by feel: each pinned schema is paid on every run.
 */
export const CORE_PINNED_TOOLS: readonly string[] = Object.freeze([
  "viper_status", "os_info", "os_system_stats",
  "os_file_read", "os_file_write", "os_file_edit", "os_directory_list", "os_grep",
  "python_environment_info", "python_environment_prepare", "python_execute",
  "job_start", "job_status", "job_list", "job_cancel", "skill_list", "progress_read", "progress_update",
  "project_memory_search", "workspace_briefing",
  // Used by >= 2% of runs (share of runs in parentheses) but previously discovered on demand:
  "os_shell_exec", // 6.0%
  "os_git_diff", "os_git_status", // 3.7% each
  "viper_usage", "os_code_outline", // 3.3% each
  "os_project_check", // 2.8%
  "work_claims", "os_git_checkpoint", // 2.3% each
  // New: continuing after a restart or a long job is only possible if the agent sees this tool without searching for it first.
  "schedule_followup", "schedule_list", // measured: the first schedule_list call changed the tool list and dropped the cache
  // 2026-11-30 (238 runs / 3 days; prefix-break log: the only tools that changed the list mid-run): each first use rewrote ~100k tokens.
  "artifact_publish", // 5.5%
  "os_image_read", // 5.0%
  // 2026-11-30 (258 runs / 3 days): every remaining "read 0" rewrite mid-run (120-160k tokens each, gap 0-4 s, so not TTL) was a
  // tool discovered mid-run. Break-even is far below 2%: a pinned schema (~150-300 tokens) is read from cache at ~10% of the
  // price on each call, one discovery rewrites the whole conversation once (x1.25). So pinned from >= 1.5% of runs, plus the
  // tools the prefix-break log showed being added together with them.
  "self_restart", // 5.8%
  "web_search", // 3.5%
  "web_read_document", "browser_fetch", "skill_read", "os_git_worktree_create", // 1.9%
  "conversation_read", // 1.6%
  // 2026-12-14 (PLAN-KOMPAKSI §8.11): without search pinned, recall after a cut means paging messageIds; Haiku gave up (2/5 vs 5/5)
  // and DeepSeek spent 21-89 recall calls against 6-8 with it.
  "conversation_search",
  "os_git_worktree_verify", // 1.2%
  // 2026-12-05 (engine.db topTools + core.log prefix-break): frequent built-in workflow/OS tools missing from pinned (email_send excluded: rare & side-effecting).
  "work_claim", "skill_execute", "os_process_list", "skill_patch",
  // 2026-12-14 un-pinned (viper_usage topTools, 894 runs / 30 days; share of runs): sandbox_exec 0%, computer_use 0%,
  // elevenlabs_status/voices/synthesize 0.2/0.1/0.1%, browser_screenshot 0.2%, skill_propose 0.3%, email_status 0.6%,
  // sandbox_info 0.8%. ~4.7 KB of schema (~1.9k Claude tokens) left every request for tools that almost no run calls; they
  // stay discoverable through viper__search_tools. Kept despite < 1%: job_cancel (stopping a job must not need a search),
  // skill_execute and os_git_worktree_* (used deep into long runs, where a mid-run tool-list change is most expensive).
]);

/** Built into the engine, so they carry no `os__` prefix and are always offered. */
export const ENGINE_EAGER_TOOLS: readonly string[] = Object.freeze(["viper_ask_user", "agent_spawn", "agent_wait"]);

/**
 * Sent with their full schema to EVERY model; the other pinned tools are only listed or deferred (models/compact-tools.ts).
 * One list on purpose: a model added later behaves like the others without its own tuning.
 *
 * Chosen from use: share of 2560 runs / 30 days over all providers (tool_calls, 2026-12-24), plus the engine tools with long rules.
 * Every name must also be in CORE_PINNED_TOOLS, otherwise loading it mid-run would change the tool list and drop the cache.
 */
export const CORE_EAGER_TOOLS: readonly string[] = Object.freeze([
  "os_shell_exec", "os_grep", "os_directory_list", "os_file_read", // 32-48%
  "progress_update", "os_file_write", "os_file_edit", "python_execute", "job_status", "job_start", // 7.6-20%
  "progress_read", "os_project_check", "os_info", "viper_status", "os_git_status", "artifact_publish", // 3.6-6.6%
  "python_environment_info", // 2.9%, but python_execute and job_start need the revision it returns
  ...ENGINE_EAGER_TOOLS,
]);

/** Pro default when the env does not choose its own pinned list; keeps recall tools pinned when history is enabled. */
export function withCorePinned<T extends { readonly pinned: readonly string[] }>(config: T, env: Readonly<Record<string, string | undefined>>): T {
  if (env.VIPER_TOOL_PINNED?.trim()) return config;
  const historyOff = env.VIPER_CONVERSATION_HISTORY_ENABLED?.trim().toLowerCase() === "false";
  if (historyOff) {
    return { ...config, pinned: CORE_PINNED_TOOLS.filter(tool => tool !== "conversation_read" && tool !== "conversation_search") };
  }
  return { ...config, pinned: CORE_PINNED_TOOLS };
}
