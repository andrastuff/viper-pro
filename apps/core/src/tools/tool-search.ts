import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export interface IndexedToolEntry {
  readonly name: string;
  readonly description: string;
  readonly source: string;
  readonly tags?: readonly string[];
  readonly inputSchema?: Record<string, unknown>;
}

export interface ToolSearchMatch extends IndexedToolEntry {
  readonly score: number;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

function scoreTool(entry: IndexedToolEntry, queryLower: string, queryTokens: readonly string[]): number {
  const nameLower = entry.name.toLowerCase();
  const descLower = entry.description.toLowerCase();
  const sourceLower = entry.source.toLowerCase();
  const tagText = (entry.tags ?? []).join(" ").toLowerCase();

  let score = 0;
  if (nameLower === queryLower) score += 20;
  else if (nameLower.includes(queryLower)) score += 10;

  for (const token of queryTokens) {
    if (nameLower.includes(token)) score += 5;
    if (tagText.includes(token)) score += 3;
    if (sourceLower.includes(token)) score += 2;
    if (descLower.includes(token)) score += 1.5;
  }
  return score;
}

/**
 * Lightweight on-demand tool catalog index for discovering relevant MCP/plugin tool schemas
 * without loading hundreds of definitions into every prompt turn.
 */
export class ToolCatalogIndex {
  private readonly entries = new Map<string, IndexedToolEntry>();

  constructor(initial: readonly IndexedToolEntry[] = []) {
    for (const item of initial) this.entries.set(item.name, item);
  }

  register(entry: IndexedToolEntry): void {
    this.entries.set(entry.name, entry);
  }

  registerMany(entries: readonly IndexedToolEntry[]): void {
    for (const entry of entries) this.entries.set(entry.name, entry);
  }

  get size(): number {
    return this.entries.size;
  }

  listNames(): readonly string[] {
    return [...this.entries.keys()];
  }

  search(query: string, limit = 8): readonly ToolSearchMatch[] {
    const trimmed = query.trim().toLowerCase();
    const max = Math.max(1, Math.min(25, limit));
    const all = [...this.entries.values()];
    if (!trimmed) {
      return all.slice(0, max).map((entry) => ({ ...entry, score: 1 }));
    }
    const tokens = tokenize(trimmed);
    const ranked: ToolSearchMatch[] = [];
    for (const entry of all) {
      const score = scoreTool(entry, trimmed, tokens);
      if (score > 0) ranked.push({ ...entry, score });
    }
    ranked.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return ranked.slice(0, max);
  }
}

/** Registers `viper_tool_search` on an MCP server to fetch matching tool schemas on demand. */
export function registerToolSearchTool(server: McpServer, getCatalog: () => ToolCatalogIndex): void {
  server.registerTool(
    "viper_tool_search",
    {
      description: "Search available MCP, plugin, and OS tools by keyword to inspect their schemas on-demand without bloating context.",
      inputSchema: z.object({
        query: z.string().max(120).describe("Keyword or capability to search (e.g. 'postgres', 'calendar', 'git')"),
        limit: z.number().int().min(1).max(25).default(8).optional(),
      }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const matches = getCatalog().search(args.query, args.limit ?? 8);
      return {
        structuredContent: { kind: "viper_tool_search_v1", totalIndexed: getCatalog().size, matches },
        content: [{ type: "text" as const, text: JSON.stringify(matches, null, 2) }],
      };
    },
  );
}

/**
 * Lazy Tool Surface selector: when total tools exceed `maxDirectTools`, keeps only core
 * tools plus `viper_tool_search` & `viper_code_mode` in the initial prompt, deferring
 * the rest to on-demand discovery.
 */
/** Engine tool aliases are `<namespace>__<tool>` (os__os_file_read); policy lists use the bare tool name. */
function bareToolName(name: string): string {
  const cut = name.indexOf("__");
  return cut > 0 ? name.slice(cut + 2) : name;
}

/** Name of the engine's discovery tool (viper-engine TOOL_SEARCH_NAME). */
export const ENGINE_SEARCH_TOOL = "viper__search_tools";

export function selectLazyToolSurface(
  allToolNames: readonly string[],
  coreToolNames: ReadonlySet<string>,
  maxDirectTools = 25,
): { readonly direct: readonly string[]; readonly deferred: readonly string[]; readonly lazyActive: boolean } {
  // The engine's own discovery already narrows the list (search tool + pinned + loaded): narrowing again by name only drops tools.
  if (allToolNames.length <= maxDirectTools || allToolNames.includes(ENGINE_SEARCH_TOOL)) {
    return { direct: [...allToolNames], deferred: [], lazyActive: false };
  }
  const alwaysInclude = new Set([...coreToolNames, "viper_tool_search", "viper_code_mode", "viper_batch_tools"]);
  const direct: string[] = [];
  const deferred: string[] = [];
  for (const name of allToolNames) {
    if (alwaysInclude.has(name) || alwaysInclude.has(bareToolName(name))) direct.push(name);
    else deferred.push(name);
  }
  // Never send a model an empty tool list: it then writes tool calls as plain text.
  if (direct.length === 0) return { direct: [...allToolNames], deferred: [], lazyActive: false };
  return { direct, deferred, lazyActive: true };
}
