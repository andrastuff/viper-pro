import type { TelegramEngineClient } from "./gateway.js";
import type { ChatState } from "./state.js";
import { telegramInput } from "./origin.js";
import { rejectedRunModel } from "./polling.js";
import { dropQueued } from "./queue.js";

/** "Telegram · <first message>": the sidebar shows what the chat is about; reader.ts still detects the source from the prefix. */
export function telegramConversationTitle(text: string): string {
  const snippet = text.replace(/\s+/g, " ").trim();
  if (!snippet) return "Telegram";
  return `Telegram · ${snippet.length > 60 ? `${snippet.slice(0, 59).trimEnd()}…` : snippet}`;
}

export async function prepareTelegramRun(
  client: TelegramEngineClient, chat: ChatState, text: string, key: string, autoContinues: number,
  persist: () => Promise<void>, signal: AbortSignal, updateId?: number, memoryScopeKey?: string,
) {
  if (!chat.conversationId) {
    const conversation = await client.createConversation({ title: telegramConversationTitle(text),
      ...(memoryScopeKey ? { memoryScopeKey } : {}) }, { signal });
    chat.conversationId = conversation.conversationId;
    chat.runCursor = 0;
    // The run's idempotency key is scoped to this conversation, including retries after restart.
    try { await persist(); }
    catch (error) { delete chat.conversationId; delete chat.runCursor; throw error; }
  }
  if (signal.aborted) return undefined;
  const effort = await pinEffort(client, chat, key, persist, signal);
  if (signal.aborted) return undefined;
  const body = { input: { content: telegramInput([{ type: "text", text }]) }, ...(effort ? { options: { effort } } : {}) };
  const run = await client.startRun(chat.conversationId, body, key).catch(error => {
    if (rejectedRunModel(error)) delete chat.pendingStart;
    throw error;
  });
  const delivered = chat.pendingStart?.deliveredRunIds?.includes(run.runId);
  delete chat.pendingStart;
  dropQueued(chat, key);
  if (updateId !== undefined) chat.lastTextUpdateId = updateId;
  if (delivered) { await persist(); return undefined; }
  chat.activeRunId = run.runId;
  chat.autoContinues = autoContinues;
  delete chat.deliveredParts;
  delete chat.deliveredNoteSequence;
  delete chat.deliveredDocuments;
  await persist();
  return run.runId;
}

/** Preserve the request body for Engine idempotency when Web changes the account default before a retry. */
async function pinEffort(client: TelegramEngineClient, chat: ChatState, key: string, persist: () => Promise<void>, signal: AbortSignal) {
  if (!client.models?.currentEffort) return undefined;
  if (chat.pendingStart?.key === key) return chat.pendingStart.effort;
  const effort = await client.models.currentEffort(signal);
  const previous = chat.pendingStart;
  chat.pendingStart = { key, ...(effort ? { effort } : {}) };
  try { await persist(); }
  catch (error) {
    if (previous) chat.pendingStart = previous;
    else delete chat.pendingStart;
    throw error;
  }
  return effort;
}
