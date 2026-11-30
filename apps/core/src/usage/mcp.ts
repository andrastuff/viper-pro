import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { runDiagnostics, runToolDiagnostics, usageByCall, usageByRun, usageByTool, usageSummary } from "./summary.js";
import { parseToolDiscoveryConfig } from "viper-engine";
import { withCorePinned } from "../config/core-tools.js";
import { sharedPrefixProbe } from "../runtime/prefix-probe.js";

interface Queryable { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }>; readonly dialect?: string }

export const USAGE_TOOL_NAMES = ["viper_usage"] as const;

/**
 * The pinned list this process really uses (env VIPER_TOOL_PINNED or the core default). Same two steps as config/env.ts, but WITHOUT
 * parseAppConfig: that validates the whole application config (secrets, ports...) and would make a diagnostic tool fail for unrelated reasons.
 */
export function pinnedTools(env: Readonly<Record<string, string | undefined>> = process.env): readonly string[] {
  const discoveryEnv = env.VIPER_TOOL_DISCOVERY_MODE?.trim() ? env : { ...env, VIPER_TOOL_DISCOVERY_MODE: "on" };
  return withCorePinned(parseToolDiscoveryConfig(discoveryEnv), env).pinned;
}

/** Same matching rule as the engine's discovery controller: the exact alias or an alias ending in `__<name>`. */
export function isPinned(tool: string, pinned: readonly string[]): boolean {
  return pinned.some(name => tool === name || tool.endsWith(`__${name}`));
}

async function fetchRunUsage(
  db: Queryable,
  scope: TrustedScope,
  args: { runId: string; includeEvents: boolean; includeTools: boolean },
) {
  const [{ runId, calls }, diag, toolDiag] = await Promise.all([
    usageByCall(db, scope, { runId: args.runId }),
    args.includeEvents ? runDiagnostics(db, scope, { runId: args.runId }) : Promise.resolve(undefined),
    args.includeTools ? runToolDiagnostics(db, scope, { runId: args.runId }) : Promise.resolve(undefined),
  ]);
  // Which message first differed from the previous request (this process only; absent for calls made before the last restart).
  const probe = new Map(sharedPrefixProbe.forRun(args.runId).map(change => [change.modelCallId, change]));
  const merged = calls.map(call => { const prefix = probe.get(call.modelCallId); return prefix ? { ...call, prefix } : call; });
  return {
    structuredContent: {
      kind: "viper_usage_v1", runId, calls: merged,
      ...(diag ? { run: diag.run, events: diag.events } : {}),
      ...(toolDiag ? { tools: toolDiag.tools } : {}),
    },
    content: [{ type: "text" as const, text: "Usage attached." }],
  };
}

async function fetchSummaryUsage(
  db: Queryable,
  scope: TrustedScope,
  args: { days: number; topRuns: number; order: "cost" | "recent"; topTools: number },
) {
  const [byModel, byRun, byTool] = await Promise.all([
    usageSummary(db, scope, { days: args.days }),
    args.topRuns > 0 ? usageByRun(db, scope, { days: args.days, limit: args.topRuns, order: args.order }) : Promise.resolve({ runs: [] }),
    args.topTools > 0 ? usageByTool(db, scope, { days: args.days, limit: args.topTools }) : Promise.resolve(undefined),
  ]);
  const pinned = byTool ? pinnedTools() : [];
  const toolUsage = byTool ? { totalRuns: byTool.totalRuns, tools: byTool.tools.map(row => ({ ...row, pinned: isPinned(row.tool, pinned) })) } : undefined;
  return {
    structuredContent: {
      kind: "viper_usage_v1", days: byModel.days, since: byModel.since, models: byModel.models, total: byModel.total, runs: byRun.runs,
      ...(toolUsage ? { toolUsage } : {}),
    },
    content: [{ type: "text" as const, text: "Usage attached." }],
  };
}

/**
 * Token usage of the caller's own runs, read from the engine ledger. The agent measures where tokens go (which model, which
 * runs, how large the context per call is) instead of guessing. Scope comes from the engine credential, never from arguments.
 */
export function registerUsageTool(server: McpServer, db: Queryable, scope?: TrustedScope) {
  server.registerTool("viper_usage", {
    description: "Token usage of this user's own runs from the engine ledger: totals per model (calls, input/output/cache tokens, cache hit ratio) and the most expensive runs "
      + "(avg/max input per call = context size; many calls with small input = looping). Use it to decide token optimisations from numbers, and to check them after a change. order=recent lists the newest runs first (find the run you just did, e.g. after a restart; each run has lastCallAt). Pass runId (one of `runs`) to get that run's calls in order with the gap since the previous call and the cache-write share: a full rewrite after a long gap = cache TTL expired, a rewrite on every step = unstable prompt prefix. Pass includeEvents=true with runId to also inspect run status and recent run_events (e.g. run.failed reason), and includeTools=true to inspect recent tool_calls (status, attempts, outcomeSummary) in one call. `prefix` (calls made since the last restart) names the first message that differed from the previous request: id/role, rewritten vs replaced, share of the request before it, and whether the tool list changed. topTools>0 adds tool usage (runs and share of runs using each tool, marked pinned or not): with tool discovery on, calling an unpinned tool changes the tool list and invalidates the prompt cache, so pin what many runs use. Read-only.",
    inputSchema: z.object({ days: z.number().int().min(1).max(90).default(3), topRuns: z.number().int().min(0).max(20).default(8),
      runId: z.string().trim().min(1).max(128).optional(), includeEvents: z.boolean().default(false), includeTools: z.boolean().default(false),
      order: z.enum(["cost", "recent"]).default("cost"), topTools: z.number().int().min(0).max(100).default(0) }).strict(),
    annotations: { readOnlyHint: true },
  }, async (args) => {
    try {
      if (!scope) throw new Error("Usage requires an engine-issued scoped credential");
      return args.runId
        ? await fetchRunUsage(db, scope, { runId: args.runId, includeEvents: args.includeEvents, includeTools: args.includeTools })
        : await fetchSummaryUsage(db, scope, args);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { isError: true, structuredContent: { kind: "viper_usage_v1", error: { code: "USAGE_FAILED", message: message.slice(0, 300) } },
        content: [{ type: "text" as const, text: "Usage failed; inspect the structured result." }] };
    }
  });
}

interface UsageArgs { days: number; topRuns: number; order: "cost" | "recent"; topTools: number; includeEvents: boolean; includeTools: boolean }
const attached = (structuredContent: Record<string, unknown>) => ({ structuredContent, content: [{ type: "text" as const, text: "Usage attached." }] });

/** One run's model calls in order, optionally with its status/events and tool calls. */
async function runUsage(db: Queryable, scope: TrustedScope, args: UsageArgs & { runId: string }) {
  const [{ runId, calls }, diag, toolDiag] = await Promise.all([
    usageByCall(db, scope, { runId: args.runId }),
    args.includeEvents ? runDiagnostics(db, scope, { runId: args.runId }) : Promise.resolve(undefined),
    args.includeTools ? runToolDiagnostics(db, scope, { runId: args.runId }) : Promise.resolve(undefined),
  ]);
  // Which message first differed from the previous request (this process only; absent for calls made before the last restart).
  const probe = new Map(sharedPrefixProbe.forRun(args.runId).map(change => [change.modelCallId, change]));
  const merged = calls.map(call => { const prefix = probe.get(call.modelCallId); return prefix ? { ...call, prefix } : call; });
  return attached({ kind: "viper_usage_v1", runId, calls: merged,
    ...(diag ? { run: diag.run, events: diag.events } : {}),
    ...(toolDiag ? { tools: toolDiag.tools } : {}) });
}

/** Totals per model, the top runs, and (optionally) tool usage with each tool marked pinned or not. */
async function summaryUsage(db: Queryable, scope: TrustedScope, args: UsageArgs) {
  const [byModel, byRun, byTool] = await Promise.all([usageSummary(db, scope, { days: args.days }),
    args.topRuns > 0 ? usageByRun(db, scope, { days: args.days, limit: args.topRuns, order: args.order }) : Promise.resolve({ runs: [] }),
    args.topTools > 0 ? usageByTool(db, scope, { days: args.days, limit: args.topTools }) : Promise.resolve(undefined)]);
  const pinned = byTool ? pinnedTools() : [];
  const toolUsage = byTool ? { totalRuns: byTool.totalRuns, tools: byTool.tools.map(row => ({ ...row, pinned: isPinned(row.tool, pinned) })) } : undefined;
  return attached({ kind: "viper_usage_v1", days: byModel.days, since: byModel.since, models: byModel.models, total: byModel.total, runs: byRun.runs,
    ...(toolUsage ? { toolUsage } : {}) });
}
