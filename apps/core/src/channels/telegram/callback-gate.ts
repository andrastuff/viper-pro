import type { TelegramCallback } from "./api.js";
import { isGroupType } from "./groups.js";
import type { TelegramGroups } from "./group-router.js";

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