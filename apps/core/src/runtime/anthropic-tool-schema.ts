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

/**
 * zod `.int()` emits `maximum: 9007199254740991` / `minimum: -9007199254740991`: bounds no model can exceed, paid as
 * tokens on every call. Dropping them changes nothing the model can do; arguments are still validated server-side.
 */
function dropNoOpBounds(node: unknown): unknown {
  if (Array.isArray(node)) {
    let changed = false;
    const items = node.map(item => { const next = dropNoOpBounds(item); if (next !== item) changed = true; return next; });
    return changed ? items : node;
  }
  if (!node || typeof node !== "object") return node;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if ((key === "maximum" && value === Number.MAX_SAFE_INTEGER) || (key === "minimum" && value === Number.MIN_SAFE_INTEGER)) { changed = true; continue; }
    const next = dropNoOpBounds(value);
    if (next !== value) changed = true;
    out[key] = next;
  }
  return changed ? out : node;
}

export function slimAnthropicMcpTools(tools: readonly Tool[]): readonly Tool[] {
  return tools.map(tool => {
    const own = tool.name.startsWith("os__");
    const { $schema: dialect, ...schema } = tool.inputSchema ?? {};
    const description = own ? DESCRIPTIONS[tool.name] ?? tool.description : tool.description;
    const base = own && tool.inputSchema && dialect === MCP_DRAFT_07 ? schema : tool.inputSchema;
    const inputSchema = base === undefined ? base : dropNoOpBounds(base) as typeof tool.inputSchema;
    if (inputSchema === tool.inputSchema && description === tool.description) return tool;
    return { ...tool, inputSchema, ...(description === undefined ? {} : { description }) };
  });
}
