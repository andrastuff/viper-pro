import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { FollowupError, MAX_CHAIN, MAX_DELAY_MINUTES, MAX_PENDING, MAX_PROMPT_CHARS, type FollowupStore } from "./store.js";

export const FOLLOWUP_TOOL_NAMES = ["schedule_followup", "schedule_list", "schedule_cancel"] as const;
/** Read-only and bookkeeping tools: no approval needed (a follow-up only starts an ordinary run that obeys every normal policy). */
export const FOLLOWUP_AUTO_TOOLS = new Set<string>(FOLLOWUP_TOOL_NAMES);

/** Follow-ups of the caller only: scope comes from the engine credential, never from arguments. */
export function registerFollowupTools(server: McpServer, store: FollowupStore, scope?: TrustedScope) {
  const call = async (work: (scope: TrustedScope) => Promise<unknown>) => {
    try {
      if (!scope) throw new FollowupError("unavailable", "Follow-ups require an engine-issued scoped credential.");
      return { structuredContent: { kind: "viper_followup_v1", data: await work(scope) }, content: [{ type: "text" as const, text: "Follow-up result attached." }] };
    } catch (error) {
      const code = error instanceof FollowupError ? error.code : "failed";
      const message = error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300);
      return { isError: true, structuredContent: { kind: "viper_followup_v1", error: { code, message } },
        content: [{ type: "text" as const, text: `Follow-up failed (${code}): ${message}` }] };
    }
  };
  server.registerTool("schedule_followup", {
    description: `Schedule yourself to continue THIS conversation later, without the user: e.g. "in 3 minutes measure the cache", "when this run ends, run the tests again", or after a restart. `
      + `The prompt is a note to your future self (what to do and what to report); it starts a new run in the same conversation once due and once the current run has ended. `
      + `Survives a core restart. delayMinutes (0 = as soon as this run ends) or at (ISO time), max 7 days. At most ${MAX_PENDING} pending and ${MAX_CHAIN} follow-ups in a row; `
      + `tell the user what you scheduled. conversationId only when several chats are active.`,
    inputSchema: z.object({
      prompt: z.string().min(1).max(MAX_PROMPT_CHARS),
      delayMinutes: z.number().min(0).max(MAX_DELAY_MINUTES).optional(),
      at: z.string().min(10).max(40).optional(),
      conversationId: z.string().min(1).max(128).optional(),
    }).strict(),
  }, args => call(s => store.create(s, args)));
  server.registerTool("schedule_list", {
    description: "List your scheduled follow-ups (pending first) with status pending/started/cancelled/failed, due time, chain depth and the run they started.",
    inputSchema: z.object({ limit: z.number().int().min(1).max(50).default(20) }).strict(), annotations: { readOnlyHint: true },
  }, args => call(s => store.list(s, args.limit)));
  server.registerTool("schedule_cancel", {
    description: "Cancel a pending follow-up by id (from schedule_followup or schedule_list). A follow-up that already started is not affected.",
    inputSchema: z.object({ id: z.string().min(1).max(64) }).strict(),
  }, args => call(s => store.cancel(s, args.id)));
}
