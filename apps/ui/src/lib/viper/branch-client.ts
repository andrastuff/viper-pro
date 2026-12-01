/** Conversation branching on the engine (POST /api/v1/conversations/{id}/fork). */
export interface ConversationForked {
  readonly conversationId: string;
  readonly forkedFrom: string;
  readonly untilMessageId: string;
  readonly copied: number;
  readonly title?: string;
}

type Requester = <T>(method: "GET" | "POST" | "DELETE" | "PUT", path: string, body?: unknown, headers?: Record<string, string>) => Promise<T>;

export function branchClient(request: Requester) {
  return {
    /** Copies the history up to a final answer (`untilMessageId`) into a new conversation; the source is unchanged. */
    forkConversation: (conversationId: string, untilMessageId: string, title?: string) =>
      request<ConversationForked>("POST", `/api/v1/conversations/${encodeURIComponent(conversationId)}/fork`, { untilMessageId, ...(title ? { title } : {}) }),
  };
}
