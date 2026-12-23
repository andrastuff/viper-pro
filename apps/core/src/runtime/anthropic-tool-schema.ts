import type { EngineModel } from "viper-engine";

type Tool = Parameters<EngineModel["gateway"]["generate"]>[0]["tools"][number];
const MCP_DRAFT_07 = "http://json-schema.org/draft-07/schema#";

const DESCRIPTIONS: Readonly<Record<string, string>> = {
  os__viper_usage: "Read your token ledger by model or run. Reports input/output/cache and call counts. Use order=recent to find a run, runId for per-call timing/cache/prefix diagnostics, includeEvents for run events, includeTools for tool attempts, topTools for frequent tools and pin status. A long gap can explain cache expiry; a changed tool list or rewritten prefix can explain a miss.",
  os__viper_status: "Read session role, sandbox/Docker status and tool availability. Includes startup fingerprint/build freshness, repository changes and work claims, and the active model/auth mode for new runs. Use when resuming or a tool seems missing. Admin settings control policy.",
  os__os_grep: "Search workspace files with bounded matches. Literal by default; regex is time-limited. Supports filePattern globs. Skips dependencies, VCS/build directories and generated files unless the file is named directly.",
  os__project_memory_search: "Recall project decisions, facts and pitfalls before nontrivial work or retrying a failure. Keyword search with Indonesian/English stemming; empty query lists recent notes. Verify relevant notes before acting.",
  os__workspace_briefing: "Read stored workspace progress, decisions, pitfalls, background jobs and suggestions. Use at session start, resumption or before multi-step work. An optional project narrows the report.",
  os__progress_update: "Show progress in the UI. Record the plan before multi-step work, then update steps and evidence after milestones and completion. Send it together with the next tool calls, not as a step of its own. expectedRevision=0 creates a record. Read the current revision first when updating or after a conflict. The database is authoritative.",
};

/**
 * zod `.int()` emits `maximum: 9007199254740991` / `minimum: -9007199254740991`: bounds no model can exceed, paid as
 * tokens on every call. Dropping them changes nothing the model can do; arguments are still validated server-side.
 */
function isNoOpBound(key: string, value: unknown): boolean {
  return (key === "maximum" && value === Number.MAX_SAFE_INTEGER) || (key === "minimum" && value === Number.MIN_SAFE_INTEGER);
}

function dropBoundsInArray(node: readonly unknown[]): unknown {
  let changed = false;
  const items = node.map(item => { const next = dropNoOpBounds(item); if (next !== item) changed = true; return next; });
  return changed ? items : node;
}

function dropBoundsInObject(node: Record<string, unknown>): unknown {
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (isNoOpBound(key, value)) { changed = true; continue; }
    const next = dropNoOpBounds(value);
    if (next !== value) changed = true;
    out[key] = next;
  }
  return changed ? out : node;
}

function dropNoOpBounds(node: unknown): unknown {
  if (Array.isArray(node)) return dropBoundsInArray(node);
  if (!node || typeof node !== "object") return node;
  return dropBoundsInObject(node as Record<string, unknown>);
}

function slimDescription(tool: Tool, own: boolean): string | undefined {
  return own ? DESCRIPTIONS[tool.name] ?? tool.description : tool.description;
}

/** Draft-07 `$schema` is implied by the MCP client, so it is not worth its tokens on every call. */
function slimSchema(tool: Tool, own: boolean): Tool["inputSchema"] {
  if (!tool.inputSchema) return tool.inputSchema;
  const { $schema: dialect, ...schema } = tool.inputSchema;
  const base = own && dialect === MCP_DRAFT_07 ? schema : tool.inputSchema;
  return dropNoOpBounds(base) as Tool["inputSchema"];
}

function slimTool(tool: Tool): Tool {
  const own = tool.name.startsWith("os__");
  const description = slimDescription(tool, own);
  const inputSchema = slimSchema(tool, own);
  if (inputSchema === tool.inputSchema && description === tool.description) return tool;
  return { ...tool, inputSchema, ...(description === undefined ? {} : { description }) };
}

export function slimAnthropicMcpTools(tools: readonly Tool[]): readonly Tool[] {
  return tools.map(slimTool);
}
