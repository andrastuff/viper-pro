export interface MemoryNote {
  readonly schemaVersion: 1; readonly noteId: string; readonly revision: number; readonly status: "active" | "deleted";
  readonly trust: "user_asserted"; readonly text?: string; readonly createdAt: number; readonly updatedAt: number;
  readonly source?: { readonly conversationId: string; readonly messageId: string; readonly role: "user" };
}
export interface MemoryPage { readonly schemaVersion: 1; readonly items: readonly MemoryNote[]; readonly hasMore: boolean }
export interface MemorySuggestion { readonly id: string; readonly text: string; readonly reason: string }
export interface MemoryInput { readonly text: string; readonly requestId: string; readonly noteId?: string; readonly expectedRevision?: number }
