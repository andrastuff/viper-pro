import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { QueryableDb } from "../runtime/provisioning.js";
import { toolFailure } from "../server/tool-errors.js";
import { learningCandidates } from "./candidates.js";
import { readLedger } from "./ledger.js";
import { repeatedPythonHelpers } from "./helpers.js";

export const LEARNING_READ_TOOLS = ["tool_learning_candidates"] as const;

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
}
