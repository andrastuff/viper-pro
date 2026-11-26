import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { usageByRun, usageSummary } from "./summary.js";

interface Queryable { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }>; readonly dialect?: string }

export const USAGE_TOOL_NAMES = ["viper_usage"] as const;

/**
 * Token usage of the caller's own runs, read from the engine ledger. The agent measures where tokens go (which model, which
 * runs, how large the context per call is) instead of guessing. Scope comes from the engine credential, never from arguments.
 */
export function registerUsageTool(server: McpServer, db: Queryable, scope?: TrustedScope) {
  server.registerTool("viper_usage", {
    description: "Token usage of this user's own runs from the engine ledger: totals per model (calls, input/output/cache tokens, cache hit ratio) and the most expensive runs "
      + "(avg/max input per call = context size; many calls with small input = looping). Use it to decide token optimisations from numbers, and to check them after a change. Read-only.",
    inputSchema: z.object({ days: z.number().int().min(1).max(90).default(3), topRuns: z.number().int().min(0).max(20).default(8) }).strict(),
    annotations: { readOnlyHint: true },
  }, async (args) => {
    try {
      if (!scope) throw new Error("Usage requires an engine-issued scoped credential");
      const [byModel, byRun] = await Promise.all([usageSummary(db, scope, { days: args.days }),
        args.topRuns > 0 ? usageByRun(db, scope, { days: args.days, limit: args.topRuns }) : Promise.resolve({ runs: [] })]);
      return { structuredContent: { kind: "viper_usage_v1", days: byModel.days, since: byModel.since, models: byModel.models, total: byModel.total, runs: byRun.runs },
        content: [{ type: "text" as const, text: "Usage attached." }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { isError: true, structuredContent: { kind: "viper_usage_v1", error: { code: "USAGE_FAILED", message: message.slice(0, 300) } },
        content: [{ type: "text" as const, text: "Usage failed; inspect the structured result." }] };
    }
  });
}
