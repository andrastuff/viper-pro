import { isViperApiError, type ViperClient } from "@/lib/viper/client";
import { handoffConversationTitle } from "./context-handoff";
import { chatError } from "./http-mapping";
import type { ChatError, ConversationSummary } from "./types";

const BUSY_MESSAGE = "Percakapan ini masih diproses. Tunggu sampai Viper selesai, lalu hapus lagi.";

/** Deletes one conversation on the host. Already gone (404) counts as deleted; returns a user-facing error or null. */
export async function deleteOnHost(api: ViperClient, conversationId: string): Promise<ChatError | null> {
  try {
    await api.deleteConversation(conversationId);
    return null;
  } catch (error) {
    if (isViperApiError(error) && error.status === 404) return null;
    if (isViperApiError(error) && error.code === "INVALID_STATE") return { kind: "unknown", message: BUSY_MESSAGE, retryable: false };
    return { ...chatError(error), retryable: false };
  }
}

/**
 * Deletes every conversation in the user's history (page by page). Conversations that cannot be deleted
 * now (a run still active) are skipped and reported; returns the deleted ids and the first error.
 */
export async function deleteAllOnHost(api: ViperClient): Promise<{ deleted: string[]; error: ChatError | null }> {
  const deleted: string[] = [];
  const skipped = new Set<string>();
  let firstError: ChatError | null = null;
  for (let round = 0; round < 20; round += 1) {
    let items: readonly { conversationId: string }[];
    try {
      items = (await api.conversations(100)).items.filter((item) => !skipped.has(item.conversationId));
    } catch (error) {
      return { deleted, error: firstError ?? { ...chatError(error), retryable: false } };
    }
    if (items.length === 0) break;
    for (const item of items) {
      const error = await deleteOnHost(api, item.conversationId);
      if (error === null) deleted.push(item.conversationId);
      else { skipped.add(item.conversationId); firstError ??= error; }
    }
  }
  return { deleted, error: firstError };
}

/** Conversations where Viper waits for an answer; empty on older hosts or any failure (the list must still load). */
async function waitingIds(api: ViperClient): Promise<ReadonlySet<string>> {
  try { return new Set((await api.waitingConversations()).conversationIds); } catch { return new Set(); }
}

/** The user's history from the host (newest first). Older hosts without the list endpoint: this session's list. 401 propagates. */
export async function listOnHost(api: ViperClient, fallback: () => ConversationSummary[]): Promise<readonly ConversationSummary[]> {
  try {
    const [page, asking] = await Promise.all([api.conversations(), waitingIds(api)]);
    return page.items.map((item) => ({ id: item.conversationId, title: handoffConversationTitle(item.title ?? "Percakapan"), updatedAt: item.updatedAt,
      ...(asking.has(item.conversationId) ? { waiting: true } : {}) }));
  } catch (error) {
    if (isViperApiError(error) && error.status === 401) throw error;
    return fallback().sort((a, b) => b.updatedAt - a.updatedAt);
  }
}
