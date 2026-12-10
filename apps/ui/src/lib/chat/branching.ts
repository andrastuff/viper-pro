import type { ViperClient } from "@/lib/viper/client";
import type { PublicMessage } from "@/lib/viper/types";
import { rememberBranchOrigin } from "./branch-origins";
import { refreshHistory } from "./history-events";
import { textOf } from "./http-mapping";
import { BUSY_STATUSES, type ChatDriver, type ChatMessage } from "./types";

/**
 * Conversation branching (PLAN-BRANCHING). Everything becomes a fork of the history into a new conversation; the
 * original never changes:
 * - branch (assistant bubble): copy up to and including this answer;
 * - retry  (assistant bubble): copy up to the answer before it, then send the same question again;
 * - edit   (user bubble): copy up to the answer before it, then send the edited text.
 * UI bubbles and engine messages are matched by the order of user messages, which both sides share (live
 * bubbles have local ids and one assistant bubble merges a whole turn).
 */
export type BranchMode = "branch" | "retry" | "edit";
export interface BranchRequest { readonly messageId: string; readonly mode: BranchMode; readonly text?: string }
export interface BranchPlan { readonly untilMessageId: string | null; readonly resend?: string; readonly image?: ChatMessage["image"] }
/** imageOnly: the question was only an image; text turns are what both sides count, so it cannot be placed. */
export type BranchProblem = "unknown" | "unfinished" | "imageOnly";

// Turns are counted the same way on both sides: user messages WITH text. Image-only messages (no text) are not shown
// after a reload, so counting them would shift every later turn.
const isUserTurn = (message: PublicMessage) => message.role === "user" && textOf(message.content) !== "";
const isTurnBubble = (message: ChatMessage) => message.role === "user" && message.text.trim() !== "";

/** The engine's final answer of turn n (1-based), null for n = 0, or "unfinished" when that turn ended mid tool step. */
export function finalAnswerOfTurn(history: readonly PublicMessage[], n: number): string | null | "unfinished" {
  if (n === 0) return null;
  const starts = history.flatMap((message, index) => (isUserTurn(message) ? [index] : []));
  const start = starts[n - 1];
  if (start === undefined) return "unfinished";
  const turn = history.slice(start + 1, starts[n] ?? history.length);
  const final = turn.findLast((message) => message.role === "assistant");
  return final && final.role === "assistant" && (final.toolCalls?.length ?? 0) === 0 ? final.id : "unfinished";
}

/** The user message a request re-sends: the turn's own question (retry) or the edited bubble (edit). */
function sourceBubble(ui: readonly ChatMessage[], index: number, mode: BranchMode): ChatMessage | BranchProblem {
  const own = mode === "edit" ? ui[index] : ui.slice(0, index).findLast((message) => message.role === "user");
  if (own && isTurnBubble(own)) return own;
  return own?.image ? "imageOnly" : "unknown";
}

/** Index (1-based) of user turns in full engine history. */
function historyTurnStarts(history: readonly PublicMessage[]): number[] {
  return history.flatMap((message, index) => (isUserTurn(message) ? [index] : []));
}

/**
 * Maps a UI user-turn bubble (`ui[userIdx]`) to its 1-based turn number in full `history`, even when `ui` only holds a
 * paginated tail (`ConversationWindow.recent`). Matches exact server IDs first, then anchors from known neighbors or tail.
 */
function resolveHistoryTurn(ui: readonly ChatMessage[], userIdx: number, history: readonly PublicMessage[]): number | null {
  const starts = historyTurnStarts(history);
  const byId = (bubble: ChatMessage) => {
    const pos = history.findIndex((message) => message.id === bubble.id);
    if (pos < 0) return -1;
    const turn = starts.indexOf(pos);
    return turn >= 0 ? turn + 1 : -1;
  };
  const direct = byId(ui[userIdx]!);
  if (direct > 0) return direct;
  let offset = 0;
  for (let i = userIdx - 1; i >= 0; i--) {
    if (!isTurnBubble(ui[i]!)) continue;
    offset++;
    const anchored = byId(ui[i]!);
    if (anchored > 0) return anchored + offset;
  }
  const turnsAfter = ui.slice(userIdx + 1).filter(isTurnBubble).length;
  const fromTail = starts.length - turnsAfter;
  return fromTail >= 1 ? fromTail : null;
}

/** Where to cut and what to send again for a request on a bubble. */
export function branchPlan(ui: readonly ChatMessage[], history: readonly PublicMessage[], request: BranchRequest): BranchPlan | BranchProblem {
  const index = ui.findIndex((message) => message.id === request.messageId);
  if (index < 0) return "unknown";
  if (request.mode === "branch") {
    const userIdx = ui.slice(0, index).findLastIndex(isTurnBubble);
    if (userIdx < 0) return { untilMessageId: null };
    const turn = resolveHistoryTurn(ui, userIdx, history);
    if (turn === null) return "unknown";
    const until = finalAnswerOfTurn(history, turn);
    return until === "unfinished" ? until : { untilMessageId: until };
  }
  return resendPlan(ui, history, request, index);
}

/** Retry / edit: cut before the question and send it (or its edit) again, with its inline image. */
function resendPlan(ui: readonly ChatMessage[], history: readonly PublicMessage[], request: BranchRequest, index: number): BranchPlan | BranchProblem {
  const own = sourceBubble(ui, index, request.mode);
  if (typeof own === "string") return own;
  const userIdx = request.mode === "edit" ? index : ui.slice(0, index).findLastIndex((message) => message.role === "user");
  const turn = userIdx >= 0 ? resolveHistoryTurn(ui, userIdx, history) : null;
  if (turn === null) return "unknown";
  const until = finalAnswerOfTurn(history, turn - 1);
  if (until === "unfinished") return until;
  const resend = ((request.mode === "edit" ? request.text : own.text) ?? "").trim();
  if (!resend) return "unknown";
  return own.image ? { untilMessageId: until, resend, image: own.image } : { untilMessageId: until, resend };
}

export interface BranchContext {
  readonly api: Pick<ViperClient, "conversation" | "forkConversation">;
  readonly driver: Pick<ChatDriver, "getState" | "open" | "reset" | "send">;
}

/** Runs a branch request; returns a problem code or null. The new conversation opens (and resends) on success. */
export async function branchConversation(ctx: BranchContext, request: BranchRequest): Promise<BranchProblem | "busy" | null> {
  const state = ctx.driver.getState();
  const source = state.conversationId;
  if (source === null || BUSY_STATUSES.includes(state.status)) return "busy";
  const snapshot = await ctx.api.conversation(source);
  const plan = branchPlan(state.messages, snapshot.messages, request);
  if (typeof plan === "string") return plan;
  if (plan.untilMessageId === null) ctx.driver.reset();
  else {
    const forked = await ctx.api.forkConversation(source, plan.untilMessageId);
    rememberBranchOrigin(forked.conversationId, { from: source, title: snapshot.title ?? "" });
    refreshHistory();
    await ctx.driver.open(forked.conversationId);
  }
  if (plan.resend && plan.image) await ctx.driver.send(plan.resend, { image: plan.image });
  else if (plan.resend) await ctx.driver.send(plan.resend);
  return null;
}
