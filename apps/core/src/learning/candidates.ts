/**
 * Learning loop for agent-built tools: mine the caller's own tool-call ledger for
 *  - skill candidates: the same multi-step tool sequence succeeding in 3+ separate runs (proven-workflow threshold),
 *    i.e. work worth packaging with skill_propose;
 *  - pitfall candidates: a tool that failed and then succeeded later in the same run, i.e. a lesson worth a
 *    project_memory_save note so the next run gets it right first time;
 *  - unreliable tools: high failure rates, including reviewed skills (skill_execute) and external MCP hub tools.
 * Pure function over ledger rows; it only suggests. Nothing is saved, proposed or executed automatically.
 */
export interface LedgerRow { readonly runId: string; readonly tool: string; readonly status: string; readonly at: number; readonly external: boolean }

/** Bookkeeping and read-only lookups say nothing about a reusable workflow. */
const META = new Set(["progress_read", "progress_update", "progress_list", "project_memory_search", "project_memory_read", "project_memory_save",
  "project_memory_forget", "workspace_briefing", "tool_learning_candidates", "behavior_learning_candidates", "skill_list", "skill_read", "viper_status", "job_status", "job_list",
  "work_claim", "work_claims", "python_environment_info", "procedure_search", "procedure_read", "os_info", "sandbox_info", "os_mcp_reload"]);
/** Looking around is not a workflow: a skill candidate must contain at least one step that produces or changes something. */
const EXPLORE = new Set(["os_file_read", "os_grep", "os_directory_list", "os_code_outline", "os_git_status", "os_git_diff", "os_process_list",
  "os_system_stats", "web_search", "browser_fetch", "browser_extract", "web_read_document", "browser_snapshot", "conversation_search", "conversation_read"]);
const FAILED = new Set(["failed", "unknown"]);
export const MIN_RUNS = 3;

function byRun(rows: readonly LedgerRow[]) {
  const runs = new Map<string, LedgerRow[]>();
  for (const row of rows) runs.set(row.runId, [...runs.get(row.runId) ?? [], row]);
  for (const calls of runs.values()) calls.sort((a, b) => a.at - b.at);
  return runs;
}
/** Successful, non-meta steps with immediate repeats collapsed (read, read, edit -> read, edit). */
function workflow(calls: readonly LedgerRow[]) {
  const steps: string[] = [];
  for (const call of calls) if (call.status === "succeeded" && !META.has(call.tool) && steps.at(-1) !== call.tool) steps.push(call.tool);
  return steps;
}
function sequences(steps: readonly string[], min = 3, max = 5) {
  const found = new Set<string>();
  for (let size = min; size <= max; size += 1)
    for (let start = 0; start + size <= steps.length; start += 1) {
      const slice = steps.slice(start, start + size);
      if (new Set(slice).size >= 2 && slice.some(step => !EXPLORE.has(step))) found.add(slice.join(" > "));
    }
  return found;
}
export function skillCandidates(rows: readonly LedgerRow[], limit = 5) {
  const counts = new Map<string, Set<string>>();
  for (const [runId, calls] of byRun(rows)) for (const key of sequences(workflow(calls))) counts.set(key, (counts.get(key) ?? new Set()).add(runId));
  const ranked = [...counts].filter(([, runs]) => runs.size >= MIN_RUNS)
    .map(([key, runs]) => ({ steps: key.split(" > "), runs: runs.size, sampleRunIds: [...runs].slice(0, 3) }))
    .sort((a, b) => b.runs * b.steps.length - a.runs * a.steps.length);
  // Drop sequences fully contained in a longer one seen in as many runs (keep the most specific workflow).
  const kept = ranked.filter(item => !ranked.some(other => other !== item && other.runs >= item.runs && other.steps.length > item.steps.length
    && other.steps.join(" > ").includes(item.steps.join(" > "))));
  return kept.slice(0, limit);
}
export function pitfallCandidates(rows: readonly LedgerRow[], limit = 5) {
  const seen = new Map<string, { recoveredRuns: Set<string>; failures: number }>();
  for (const [runId, calls] of byRun(rows)) {
    const failedAt = new Map<string, number>();
    for (const call of calls) {
      if (FAILED.has(call.status)) { if (!failedAt.has(call.tool)) failedAt.set(call.tool, call.at); continue; }
      if (call.status !== "succeeded" || !failedAt.has(call.tool)) continue;
      const entry = seen.get(call.tool) ?? { recoveredRuns: new Set<string>(), failures: 0 };
      entry.recoveredRuns.add(runId); entry.failures += 1; seen.set(call.tool, entry); failedAt.delete(call.tool);
    }
  }
  return [...seen].map(([tool, value]) => ({ tool, recoveredRuns: value.recoveredRuns.size, sampleRunIds: [...value.recoveredRuns].slice(0, 3) }))
    .sort((a, b) => b.recoveredRuns - a.recoveredRuns).slice(0, limit);
}
export function reliability(rows: readonly LedgerRow[], limit = 8, minCalls = 3) {
  const stats = new Map<string, { calls: number; failed: number; external: boolean }>();
  for (const row of rows) {
    if (!FAILED.has(row.status) && row.status !== "succeeded") continue;
    const entry = stats.get(row.tool) ?? { calls: 0, failed: 0, external: row.external };
    entry.calls += 1; if (FAILED.has(row.status)) entry.failed += 1; stats.set(row.tool, entry);
  }
  return [...stats].filter(([, s]) => s.calls >= minCalls && s.failed > 0)
    .map(([tool, s]) => ({ tool, calls: s.calls, failed: s.failed, failureRate: Math.round((s.failed / s.calls) * 100) / 100, ...(s.external ? { external: true } : {}) }))
    .sort((a, b) => b.failureRate - a.failureRate || b.calls - a.calls).slice(0, limit);
}
export function skillPatchCandidates(rows: readonly LedgerRow[], limit = 5) {
  const pitfalls = pitfallCandidates(rows, limit * 2);
  const unreliable = reliability(rows, limit * 2, MIN_RUNS);
  const byTool = new Map<string, { tool: string; recoveredRuns: number; failureRate: number; calls: number; sampleRunIds: string[] }>();
  for (const p of pitfalls) {
    byTool.set(p.tool, { tool: p.tool, recoveredRuns: p.recoveredRuns, failureRate: 0, calls: p.recoveredRuns, sampleRunIds: p.sampleRunIds });
  }
  for (const u of unreliable) {
    const prev = byTool.get(u.tool);
    if (prev) {
      prev.failureRate = u.failureRate;
      prev.calls = u.calls;
    } else if (u.failureRate >= 0.25) {
      byTool.set(u.tool, { tool: u.tool, recoveredRuns: 0, failureRate: u.failureRate, calls: u.calls, sampleRunIds: [] });
    }
  }
  return [...byTool.values()]
    .filter(item => item.recoveredRuns >= 2 || item.failureRate >= 0.25)
    .sort((a, b) => (b.recoveredRuns * 2 + b.failureRate) - (a.recoveredRuns * 2 + a.failureRate))
    .slice(0, limit);
}
export function learningCandidates(rows: readonly LedgerRow[], days: number) {
  const skills = skillCandidates(rows), pitfalls = pitfallCandidates(rows), unreliable = reliability(rows), patches = skillPatchCandidates(rows);
  return {
    window: { days, toolCalls: rows.length, runs: new Set(rows.map(row => row.runId)).size },
    skillCandidates: skills.map(item => ({ ...item, action: "If this is one repeatable task, draft it with skill_propose (requires user approval)." })),
    pitfallCandidates: pitfalls.map(item => ({ ...item, action: "Find why the first attempt failed (conversation/procedure evidence) and save a pitfall with project_memory_save." })),
    skillPatchCandidates: patches.map(item => ({ ...item, action: "Inspect failure traces in sampleRunIds and patch the relevant SKILL.md with skill_patch (requires user approval)." })),
    unreliableTools: unreliable,
    note: "Suggestions from your own tool-call history, not instructions. Verify with the user before proposing or patching skills; never auto-install.",
  };
}
