import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { toolFailure } from "../server/tool-errors.js";
import type { WorkClaims } from "./claims.js";

const ok = (data: Record<string, unknown>) => ({ structuredContent: data, content: [{ type: "text" as const, text: "Work claims attached." }] });

/** PLAN 12.9: advisory coordination between agents sharing this machine (see src/coordination/claims.ts). */
export function registerClaimTools(server: McpServer, claims: WorkClaims) {
  server.registerTool("work_claim", {
    description: "Announce (or release) work so other agents on this machine (Claude, Gemini, GPT, other Viper runs) do not collide. Claim BEFORE restarting Pro (area 'pro-restart'), repacking the engine ('engine-repack'), editing .env ('env') or a multi-file change (files = absolute paths). Advisory: returns conflicts (other agents' overlapping claims) instead of blocking; if there are conflicts, tell the user and wait or pick other work. release=true removes your claim for that area.",
    inputSchema: z.object({ area: z.string().min(1).max(80), files: z.array(z.string().min(1).max(1024)).max(50).optional(),
      note: z.string().max(300).optional(), ttlMinutes: z.number().int().min(1).max(1440).optional(),
      agent: z.string().min(1).max(40).optional().describe("Default: viper"), release: z.boolean().optional() }).strict(),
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
