import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { toolFailure } from "../server/tool-errors.js";
import type { WorkClaims } from "./claims.js";

const ok = (data: Record<string, unknown>) => ({ structuredContent: data, content: [{ type: "text" as const, text: "Work claims attached." }] });

/** PLAN 12.9: advisory coordination between agents sharing this machine (see src/coordination/claims.ts). */
export function registerClaimTools(server: McpServer, claims: WorkClaims) {
  server.registerTool("work_claim", {
    description: "Announce (or release) work so other agents on this machine (Claude, Gemini, GPT, other Viper runs) do not collide. Claim BEFORE restarting Pro (area 'pro-restart'), repacking the engine ('engine-repack'), editing .env ('env') or a multi-file change (files = absolute paths). Advisory: returns conflicts (other agents' overlapping claims) instead of blocking; if there are conflicts, tell the user and wait or pick other work. release=true removes your claim for that area.",
    inputSchema: z.object({
      area: z.string().min(1).max(80).describe("Work area slug (e.g. 'pro-restart', 'engine-repack', 'env', or feature slug)."),
      files: z.array(z.string().min(1).max(1024)).max(50).optional().describe("Optional list of absolute file paths being edited (max 50)."),
      note: z.string().max(300).optional().describe("Optional short note describing the work (max 300 chars)."),
      ttlMinutes: z.number().int().min(1).max(1440).optional().describe("Claim TTL in minutes (integer 1..1440)."),
      agent: z.string().min(1).max(40).optional().describe("Agent identifier (default: 'viper')."),
      release: z.boolean().optional().describe("Set true to release your claim for this area."),
    }).strict(),
    annotations: { readOnlyHint: false },
  }, async args => {
    try {
      const agent = args.agent ?? "viper";
      if (args.release) return ok(await claims.release({ agent, area: args.area }));
      return ok(await claims.claim({ ...args, agent }));
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("work_claims", {
    description: "List active work claims of all agents on this machine (who works on what, until when). Check before restarts, .env edits or large edits.",
    inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true },
  }, async () => {
    try { return ok({ claims: await claims.list() }); } catch (error) { return toolFailure(error); }
  });
}
