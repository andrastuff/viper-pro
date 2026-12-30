import type { ConversationTokenUsage } from "@/lib/chat/conversation-usage";
import type { LimitDiagnostics } from "@/lib/chat/limit-diagnostics";
import type { PartialAnswer } from "@/lib/chat/partial-label";
import type { RunDiagnosis } from "@/lib/chat/run-diagnosis";
import type { ConversationPage, ConversationSnapshot, ScheduledFollowup } from "./types";

export type Requester = <T>(method: "GET" | "POST" | "DELETE" | "PUT", path: string, body?: unknown,
  headers?: Record<string, string>, signal?: AbortSignal) => Promise<T>;

const MAX_HISTORY_PAGES = 200;
type HistoryRequest = { readonly mode: "recent" | "status" } | { readonly mode: "before" | "after"; readonly cursor: string };

function historyPath(id: string, query: HistoryRequest): string {
  const params = new URLSearchParams({ history: query.mode });
  if (query.mode !== "status") params.set("limit", "30");
  if ("cursor" in query) params.set("cursor", query.cursor);
  return `/api/v1/conversations/${encodeURIComponent(id)}?${params}`;
}

/** The engine pages oldest first. Follow nextCursor to avoid dropping the newest turns of long conversations. */
async function wholeConversation(request: Requester, id: string, signal?: AbortSignal): Promise<ConversationSnapshot> {
  const path = `/api/v1/conversations/${encodeURIComponent(id)}?limit=100`;
  let page = await request<ConversationSnapshot>("GET", path, undefined, undefined, signal);
  const messages = [...page.messages];
  for (let pages = 1; page.nextCursor && pages < MAX_HISTORY_PAGES; pages += 1) {
    page = await request<ConversationSnapshot>("GET", `${path}&cursor=${encodeURIComponent(page.nextCursor)}`, undefined, undefined, signal);
    messages.push(...page.messages);
  }
  return { ...page, messages, nextCursor: undefined };
}

export function conversationOps(request: Requester) {
  return {
    createConversation: (title?: string) =>
      request<ConversationSnapshot>("POST", "/api/v1/conversations", title ? { title: title.slice(0, 200) } : {}),
    titleConversation: (id: string, title?: string) =>
      request<{ conversationId: string; title: string }>("POST", `/api/v1/conversations/${encodeURIComponent(id)}/title`, title ? { title } : {}),
    conversations: (limit = 50, cursor?: string) => request<ConversationPage>("GET", `/api/v1/conversations?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`),
    conversation: (id: string, signal?: AbortSignal) => wholeConversation(request, id, signal),
    conversationHistory: (id: string, query: HistoryRequest, signal?: AbortSignal) =>
      request<ConversationSnapshot>("GET", historyPath(id, query), undefined, undefined, signal),
    deleteConversation: (id: string) =>
      request<{ conversationId: string; deletedAt: number }>("POST", `/api/v1/conversations/${encodeURIComponent(id)}/delete`, {}),
    waitingConversations: () => request<{ conversationIds: readonly string[] }>("GET", "/api/pro/conversations/waiting"),
    /** Scheduled follow-ups of a conversation that are waiting or running. Older hosts answer 404. */
    followups: (conversationId: string) =>
      request<{ followups: readonly ScheduledFollowup[] }>("GET", `/api/pro/followups?conversationId=${encodeURIComponent(conversationId)}`),
    cancelFollowup: (id: string) => request<unknown>("POST", `/api/pro/followups/${encodeURIComponent(id)}/cancel`, {}),
    limitDiagnostics: (conversationId: string, messageId: string) => request<LimitDiagnostics>("GET",
      `/api/pro/conversations/${encodeURIComponent(conversationId)}/limit-diagnostics/${encodeURIComponent(messageId)}`),
    conversationTokenUsage: (conversationId: string) => request<ConversationTokenUsage>("GET",
      `/api/pro/conversations/${encodeURIComponent(conversationId)}/token-usage`),
    partialAnswers: (conversationId: string) => request<{ answers: readonly PartialAnswer[] }>("GET",
      `/api/pro/conversations/${encodeURIComponent(conversationId)}/partial-answers`),
    runDiagnosis: (runId: string, signal?: AbortSignal) => request<RunDiagnosis>("GET",
      `/api/pro/runs/${encodeURIComponent(runId)}/diagnosis`, undefined, undefined, signal),
  };
}
