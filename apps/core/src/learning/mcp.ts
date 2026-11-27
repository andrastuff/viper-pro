import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { QueryableDb } from "../runtime/provisioning.js";
import { toolFailure } from "../server/tool-errors.js";
import { learningCandidates } from "./candidates.js";
import { readLedger } from "./ledger.js";
import { repeatedPythonHelpers } from "./helpers.js";
import { invalidateBehaviorCache, loadBehaviorReport } from "./behavior-source.js";

export const LEARNING_READ_TOOLS = ["tool_learning_candidates", "behavior_learning_candidates"] as const;

/** Scope comes from the authenticated MCP session, never from arguments: users only learn from their own runs. */
export function registerLearningTools(server: McpServer, db: QueryableDb, scope: TrustedScope) {
  server.registerTool("tool_learning_candidates", {
    description: "Look for self-authored Python helpers from your own runs. pythonHelpers verifies the same file hash and managed environment succeeded in at least three completed runs after an agent write. Review test coverage, manifest and revision before proposing it. skillCandidates are workflow patterns only. Also returns potential pitfalls and frequent tool failures. Nothing is installed automatically.",
    inputSchema: z.object({ days: z.number().int().min(1).max(90).default(30) }).strict(), annotations: { readOnlyHint: true },
  }, async args => {
    try {
      const [ledger, pythonHelpers] = await Promise.all([readLedger(db, scope, args.days), repeatedPythonHelpers(db, scope, args.days)]);
      const data = { ...learningCandidates(ledger, args.days), pythonHelpers };
      return { structuredContent: { kind: "viper_learning_v1", data }, content: [{ type: "text" as const, text: "Learning candidates attached." }] };
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("behavior_learning_candidates", {
    description: "Find the user's recurring habits and preferences in their OWN recent chat messages (language, go-ahead replies like 'gas', commit+push, verification, restart, screenshot reports). Each candidate needs repeated evidence across conversations and says whether a saved preference already covers it. Offer open candidates one by one with viper_memory_suggest; nothing is saved until the user approves the card.",
    inputSchema: z.object({ days: z.number().int().min(1).max(90).default(30) }).strict(), annotations: { readOnlyHint: true },
  }, async args => {
    try {
      invalidateBehaviorCache(scope);
      const data = await loadBehaviorReport(db, scope, args.days);
      return { structuredContent: { kind: "viper_behavior_v1", data }, content: [{ type: "text" as const, text: "Behavior candidates attached." }] };
    } catch (error) { return toolFailure(error); }
  });
}
