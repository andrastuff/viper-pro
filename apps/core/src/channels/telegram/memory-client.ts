/** The account's own notes (engine /api/v1/memory). The bearer token decides whose they are, never an argument. */
export interface MemoryNote { readonly noteId: string; readonly revision: number; readonly text: string }
export interface MemoryPort {
  list(signal: AbortSignal): Promise<readonly MemoryNote[]>;
  /** `key` makes a repeated save of the same decision return the first note. A `scopeConversationId` keeps the note
   * only for that conversation's chat scope (one Telegram group); absent = the whole account. */
  save(text: string, key: string, signal: AbortSignal, scopeConversationId?: string): Promise<MemoryNote>;
  remove(noteId: string, revision: number, key: string, signal: AbortSignal): Promise<void>;
}

export function memoryPort(base: string, token: string, fetcher: typeof fetch): MemoryPort {
  const call = async (path: string, signal: AbortSignal, body?: unknown) => {
    const response = await fetcher(new URL(`/api/v1/memory${path}`, base), { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
    if (!response.ok) throw new Error(`memory HTTP ${response.status}`);
    return response.json() as Promise<unknown>;
  };
  return {
    list: async signal => (await call("", signal) as { items: (Partial<MemoryNote> & { status?: string })[] }).items
      .flatMap(({ noteId, revision, text, status }) => status === "active" && noteId && revision !== undefined && text ? [{ noteId, revision, text }] : []),
    save: async (text, key, signal, scopeConversationId) => await call("", signal, { text, requestId: `message-${key}`,
      ...(scopeConversationId ? { scopeConversationId } : {}) }) as MemoryNote,
    remove: async (noteId, revision, key, signal) => { await call(`/${encodeURIComponent(noteId)}/delete`, signal, { requestId: `message-${key}`, expectedRevision: revision }); },
  };
}
