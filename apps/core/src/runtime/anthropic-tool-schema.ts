import type { EngineModel } from "viper-engine";

type Tool = Parameters<EngineModel["gateway"]["generate"]>[0]["tools"][number];
const MCP_DRAFT_07 = "http://json-schema.org/draft-07/schema#";

const DESCRIPTIONS: Readonly<Record<string, string>> = {
  os__viper_usage: "Read your token ledger by model or run. Reports input/output/cache and call counts. Use order=recent to find a run, runId for per-call timing/cache/prefix diagnostics, includeEvents for run events, includeTools for tool attempts, topTools for frequent tools and pin status. A long gap can explain cache expiry; a changed tool list or rewritten prefix can explain a miss.",
  os__viper_status: "Read session role, sandbox/Docker status and tool availability. Includes startup fingerprint/build freshness, repository changes and work claims, and the active model/auth mode for new runs. Use when resuming or a tool seems missing. Admin settings control policy.",
  os__os_grep: "Search workspace files with bounded matches. Literal by default; regex is time-limited. Supports filePattern globs. Skips dependencies, VCS/build directories and generated files unless the file is named directly.",
  os__project_memory_search: "Recall project decisions, facts and pitfalls before nontrivial work or retrying a failure. Keyword search with Indonesian/English stemming; empty query lists recent notes. Verify relevant notes before acting.",
  os__workspace_briefing: "Read stored workspace progress, decisions, pitfalls, background jobs and suggestions. Use at session start, resumption or before multi-step work. An optional project narrows the report.",
  os__progress_update: "Show progress in the UI. Record the plan before multi-step work, then update steps and evidence after milestones and completion. expectedRevision=0 creates a record. Read the current revision first when updating or after a conflict. The database is authoritative.",
};

export function slimAnthropicMcpTools(tools: readonly Tool[]): readonly Tool[] {
  return tools.map(tool => {
    if (!tool.name.startsWith("os__")) return tool;
    const { $schema: dialect, ...schema } = tool.inputSchema ?? {};
    const description = DESCRIPTIONS[tool.name] ?? tool.description;
    const inputSchema = tool.inputSchema && dialect === MCP_DRAFT_07 ? schema : tool.inputSchema;
    if (inputSchema === tool.inputSchema && description === tool.description) return tool;
    return { ...tool, inputSchema, ...(description === undefined ? {} : { description }) };
  });
}
