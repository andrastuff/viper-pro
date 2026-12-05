import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { TrustedScope } from "viper-engine";
import { FollowupError, MAX_CHAIN, MAX_DELAY_MINUTES, MAX_PENDING, MAX_PROMPT_CHARS, type FollowupStore } from "./store.js";
import { SCHEDULE_TOKEN_BUDGETS } from "./schedule-store.js";

export const FOLLOWUP_AUTO_TOOLS = new Set(["schedule_followup", "schedule_list", "schedule_cancel", "schedule_delete", "schedule_pause"]);
export const FOLLOWUP_APPROVAL_TOOLS = new Set(["schedule_create", "schedule_resume", "schedule_set_enabled"]);
export const FOLLOWUP_TOOL_NAMES = [...FOLLOWUP_AUTO_TOOLS, ...FOLLOWUP_APPROVAL_TOOLS];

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
      + `Survives a core restart. delayMinutes (0 = as soon as this run ends) or at (ISO date-time; without offset, Core host local time), max 7 days. At most ${MAX_PENDING} pending and ${MAX_CHAIN} follow-ups in a row; `
      + `tell the user what you scheduled. conversationId only when several chats are active. For reminders, recurring tasks or scheduled reports, discover schedule_create.`,
    inputSchema: z.object({
      prompt: z.string().min(1).max(MAX_PROMPT_CHARS),
      delayMinutes: z.number().min(0).max(MAX_DELAY_MINUTES).optional(),
      at: z.string().min(10).max(40).optional(),
      conversationId: z.string().min(1).max(128).optional(),
    }).strict(),
  }, args => call(s => store.create(s, args)));
  registerScheduleManagement(server, store, call);
}

type ScopedCall = (work: (scope: TrustedScope) => Promise<unknown>) => Promise<CallToolResult>;

function registerScheduleManagement(server: McpServer, store: FollowupStore, call: ScopedCall) {
  const id = z.object({ id: z.string().min(1).max(64) }).strict();
  server.registerTool("schedule_create", {
    description: "Create an approved one-time reminder or recurring task in this chat. Optional delivery: email to the explicit address or Telegram to the account's paired chat (pass its numeric chat ID as a string). Use five-field cron for recurring. Default timezone is the host's. The native approval card confirms all arguments.",
    inputSchema: z.object({ kind: z.enum(["once", "recurring"]), cron: z.string().max(120).optional(), runAt: z.string().max(40).optional(),
      timezone: z.string().min(1).max(96).optional(), prompt: z.string().min(1).max(MAX_PROMPT_CHARS), target: z.enum(["chat", "telegram", "email"]).optional(),
      recipient: z.string().min(1).max(254).optional(),
      conversationId: z.string().min(1).max(128).optional(), maxTokensPerRun: z.literal(SCHEDULE_TOKEN_BUDGETS).optional() }).strict(),
  }, args => call(s => store.createSchedule(s, args)));
  server.registerTool("schedule_list", {
    description: "List your follow-ups and persistent schedules, including status, due time, timezone, and prior run status.",
    inputSchema: z.object({ limit: z.number().int().min(1).max(50).default(20), status: z.enum(["pending", "started", "failed", "cancelled", "active", "paused", "done"]).optional() }).strict(),
    annotations: { readOnlyHint: true },
  }, args => call(s => listSchedules(store, s, args.limit, args.status)));
  for (const name of ["schedule_cancel", "schedule_delete"] as const) {
    server.registerTool(name, {
      description: "Cancel a scheduled item by id. Runs that have already started are unaffected.", inputSchema: id,
    }, args => call(s => cancelSchedule(store, s, args.id)));
  }
  server.registerTool("schedule_pause", { description: "Pause future dispatch for an approved schedule.", inputSchema: id },
    args => call(s => store.schedules.change(s, args.id, "pause")));
  server.registerTool("schedule_resume", { description: "Resume a paused schedule after approval.", inputSchema: id },
    args => call(s => store.schedules.change(s, args.id, "resume")));
  server.registerTool("schedule_set_enabled", {
    description: "Enable or suspend all persistent schedules for your account. Existing engine runs continue.",
    inputSchema: z.object({ enabled: z.boolean() }).strict(),
  }, args => call(s => store.schedules.setEnabled(s, args.enabled)));
}

async function listSchedules(store: FollowupStore, scope: TrustedScope, limit: number, status?: string) {
  const [followups, schedules] = await Promise.all([store.list(scope, limit, status), store.schedules.list(scope, limit, status)]);
  const priority = (item: { status: string }) => item.status === "pending" || item.status === "active" ? 0 : 1;
  return [...followups, ...schedules].sort((a, b) => priority(a) - priority(b) || b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}

async function cancelSchedule(store: FollowupStore, scope: TrustedScope, id: string) {
  try { return await store.cancel(scope, id); }
  catch (error) {
    if (!(error instanceof FollowupError) || error.code !== "not_found") throw error;
    return store.schedules.change(scope, id, "cancel");
  }
}
