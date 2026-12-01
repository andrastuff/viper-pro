import type { ViperClient } from "@/lib/viper/client";
import { askRequestIn } from "@/lib/ask-user/request";
import type { ChatState } from "./types";

/**
 * Viper's structured question (PLAN-ASK-USER) lives in the asking assistant message as a json block; the run's events and
 * snapshot only carry its text. When the chat enters waiting_for_input, this reads the conversation once and attaches the
 * request to state.input, so the choice card can render. Only applied if the same question is still open; any failure
 * leaves the plain-text question (the user can still type an answer).
 */
export async function loadAskRequest(api: ViperClient, getState: () => ChatState, set: (patch: Partial<ChatState>) => void): Promise<void> {
  const { conversationId, input } = getState();
  if (conversationId === null || input === null || input.request !== undefined) return;
  try {
    const history = await api.conversation(conversationId);
    const last = [...history.messages].reverse().find((message) => message.role === "assistant");
    const request = last ? askRequestIn(last.content as readonly { type: string; data?: unknown }[]) : undefined;
    const now = getState();
    if (request && now.status === "waiting_for_input" && now.input?.question === input.question) set({ input: { ...now.input, request } });
  } catch { /* keep the plain-text question */ }
}
