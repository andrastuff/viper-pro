import type { TelegramCallback } from "./api.js";
import { isGroupType } from "./groups.js";
import type { TelegramGroups } from "./group-router.js";
import type { ApprovalMode } from "../../auth/approval-mode.js";
import { approvalModeCallback, stopRunId } from "./controls.js";
import { isModelCallback } from "./models.js";
import { isScheduleCallback } from "./schedules.js";

type CallbackChat = NonNullable<TelegramCallback["message"]>["chat"];

export interface CallbackGate {
  readonly api: { answer(id: string, text?: string): Promise<unknown> };
  readonly groups: TelegramGroups;
  readonly allowedChats: ReadonlySet<number>;
  /** Refuses other users' private chats and answers the refusal itself. */
  forbidden(userId?: number): boolean;
}

/**
 * Answers the refusal itself; returns the chat only when the tap may proceed.
 * Groups add owner-only rules (approvals, model choice, approval mode); private chats must be the owner's own.
 */
function allowed(gate: CallbackGate, chat: CallbackChat | undefined, actorId?: number): chat is CallbackChat {
  if (chat && isGroupType(chat.type)) return gate.groups.callbackAllowed(chat.id, actorId);
  return !!chat && (chat.type === undefined || chat.type === "private") && chat.id === actorId
    && gate.allowedChats.has(chat.id) && !gate.forbidden(actorId);
}

export async function callbackGate(gate: CallbackGate, query: TelegramCallback): Promise<CallbackChat | undefined> {
  const chat = query.message?.chat;
  const refusal = allowed(gate, chat, query.from?.id) ? gate.groups.callbackRefusal(query, chat.type) : "Akses ditolak.";
  if (refusal) await gate.api.answer(query.id, refusal);
  return refusal ? undefined : chat;
}

interface CallbackActions {
  stop(chatId: number, runId: string): Promise<unknown>;
  mode(chatId: number, mode: ApprovalMode, scope: "dm" | "group"): Promise<unknown>;
  model(chatId: number): Promise<unknown>;
  schedule(chatId: number): Promise<unknown>;
  paused(): boolean;
  answer(chatId: number): Promise<unknown>;
}

export async function routeTelegramCallback(gate: CallbackGate, query: TelegramCallback, actions: CallbackActions) {
  const chat = await callbackGate(gate, query);
  if (!chat) return;
  const stop = stopRunId(query.data);
  if (stop) return actions.stop(chat.id, stop);
  const mode = approvalModeCallback(query.data);
  if (mode) return actions.mode(chat.id, mode, isGroupType(chat.type) ? "group" : "dm");
  if (isModelCallback(query.data)) return actions.model(chat.id);
  if (isScheduleCallback(query.data)) return actions.schedule(chat.id);
  if (actions.paused()) return gate.api.answer(query.id, "Viper sedang dijeda. Ketik /resume dulu.");
  return actions.answer(chat.id);
}
