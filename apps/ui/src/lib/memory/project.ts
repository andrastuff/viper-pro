import { readBrowserToken } from "@/lib/auth/session";

export interface ProjectMemoryHit { id: string; project: string; kind: string; title: string; snippet: string }
export interface ProjectMemoryNote {
  id: string; title: string; body: string; revision: number; expiresAt: string | null;
  createdBy: string; updatedBy: string;
}

async function request<T>(suffix: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const token = readBrowserToken();
  if (!token) throw new Error("AUTHENTICATION_REQUIRED");
  const base = (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");
  const response = await fetch(`${base}/api/pro/project-memory${suffix}`, {
    method, cache: "no-store", signal: signal ?? null,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`HTTP_${response.status}`);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const projectMemory = {
  list: (query: string, signal: AbortSignal) => request<{ items: ProjectMemoryHit[] }>(`?query=${encodeURIComponent(query)}`, "GET", undefined, signal),
  read: (id: string) => request<ProjectMemoryNote>(`/${encodeURIComponent(id)}`),
  edit: (note: ProjectMemoryNote, body: string, expiresAt: string | null) =>
    request<ProjectMemoryNote>(`/${encodeURIComponent(note.id)}`, "PUT", { revision: note.revision, body, expiresAt }),
  remove: (note: ProjectMemoryNote) => request<void>(`/${encodeURIComponent(note.id)}?revision=${note.revision}`, "DELETE"),
};
