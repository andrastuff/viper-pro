import type { TelegramEngineClient } from "./gateway.js";
import type { ChatState } from "./state.js";
import { telegramInput } from "./origin.js";

/** "Telegram · <first message>": the sidebar shows what the chat is about; reader.ts still detects the source from the prefix. */
export function telegramConversationTitle(text: string): string {
  const snippet = text.replace(/\s+/g, " ").trim();
  if (!snippet) return "Telegram";
  return `Telegram · ${snippet.length > 60 ? `${snippet.slice(0, 59).trimEnd()}…` : snippet}`;
}

export async function prepareTelegramRun(
  client: TelegramEngineClient, chat: ChatState, text: string, key: string, autoContinues: number,
  persist: () => Promise<void>, signal: AbortSignal, updateId?: number,
) {
  if (!chat.conversationId) {
    const conversation = await client.createConversation({ title: telegramConversationTitle(text) }, { signal });
    chat.conversationId = conversation.conversationId;
    // The run's idempotency key is scoped to this conversation, including retries after restart.
    try { await persist(); }
    catch (error) { delete chat.conversationId; throw error; }
  }
  if (signal.aborted) return undefined;
  const run = await client.startRun(chat.conversationId, { input: { content: telegramInput([{ type: "text", text }]) } }, key);
  chat.activeRunId = run.runId;
  chat.autoContinues = autoContinues;
  if (updateId !== undefined) chat.lastTextUpdateId = updateId;
  delete chat.deliveredParts;
  delete chat.deliveredDocuments;
  await persist();
  return run.runId;
}
