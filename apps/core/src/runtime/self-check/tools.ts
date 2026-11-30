import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { z } from "zod";
import { scopeKey } from "../../workspace/access.js";
import { sharedSelfCheck } from "./gate.js";

/**
 * Viper audits itself: it lists what the self-check gate recorded and, after investigating (viper_usage with the runId,
 * includeEvents/includeTools; core.log lines viper_self_check / viper_prompt_prefix_break / viper_anthropic_cache_write),
 * closes an anomaly with its verdict, finding and a proposed fix. Proposals only: changing Viper needs the owner's approval.
 */
export const SELF_CHECK_TOOL_NAMES = ["self_check_list", "self_check_resolve"] as const;

const failure = (message: string) => ({ isError: true, content: [{ type: "text" as const, text: message }] });

export function registerSelfCheckTools(server: McpServer, scope?: TrustedScope) {
  server.registerTool("self_check_list", {
    description: "Anomalies Viper's self-check gate recorded about Viper itself (tool_error, token_leak, loop, model_error): id, runId, summary, "
      + "whether a later run was told and whether it was audited (by viper or the owner, with the audit). Default: only open ones. Read-only.",
    inputSchema: z.object({ includeResolved: z.boolean().default(false), limit: z.number().int().min(1).max(50).default(20) }).strict(),
    annotations: { readOnlyHint: true },
  }, async (args) => {
    if (!scope) return failure("Self-check requires an engine-issued scoped credential.");
    const items = [...sharedSelfCheck().ledger.list(scopeKey(scope))].reverse()
      .filter(item => args.includeResolved || item.resolvedAt === undefined).slice(0, args.limit)
      .map(({ scopeKey: _omit, ...item }) => item);
    return { structuredContent: { kind: "self_check_list_v1", anomalies: items }, content: [{ type: "text" as const, text: `${items.length} anomalies attached.` }] };
  });

  server.registerTool("self_check_resolve", {
    description: "Close one self-check anomaly AFTER investigating it (viper_usage runId + includeEvents/includeTools, core.log). verdict: expected (intended, e.g. a test), "
      + "viper_bug (Viper's own code/config), environment (machine, dependency, network), provider (model API), user_task (the task itself). finding: what you verified "
      + "(evidence, not guesses). proposedFix: a concrete change for the owner to approve; never apply it yourself in the audit.",
    inputSchema: z.object({
      id: z.uuid(),
      verdict: z.enum(["expected", "viper_bug", "environment", "provider", "user_task"]),
      finding: z.string().trim().min(10).max(2000),
      proposedFix: z.string().trim().min(5).max(2000).optional(),
    }).strict(),
  }, async (args) => {
    if (!scope) return failure("Self-check requires an engine-issued scoped credential.");
    const changed = sharedSelfCheck().ledger.resolve(scopeKey(scope), args.id, "viper",
      { verdict: args.verdict, finding: args.finding, ...(args.proposedFix ? { proposedFix: args.proposedFix } : {}) });
    if (changed === 0) return failure("Anomaly not found for this account, or already audited.");
    return { structuredContent: { kind: "self_check_resolve_v1", id: args.id, resolvedBy: "viper" }, content: [{ type: "text" as const, text: "Audit recorded." }] };
  });
}
