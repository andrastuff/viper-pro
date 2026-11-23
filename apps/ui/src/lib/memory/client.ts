import type { MemoryInput, MemoryNote, MemoryPage } from "./types";

type Request = <T>(method: "GET" | "POST", path: string, body?: unknown) => Promise<T>;
export function memoryClient(request: Request) {
  return {
    list: (query = "") => request<MemoryPage>("GET", `/api/v1/memory${query ? `?query=${encodeURIComponent(query)}` : ""}`),
    save: (input: MemoryInput) => {
      const { noteId, ...body } = input;
      return request<MemoryNote>("POST", noteId ? `/api/v1/memory/${encodeURIComponent(noteId)}/correct` : "/api/v1/memory", body);
    },
    delete: (note: MemoryNote, requestId: string) => request<MemoryNote>("POST", `/api/v1/memory/${encodeURIComponent(note.noteId)}/delete`,
      { requestId, expectedRevision: note.revision }),
  };
}
