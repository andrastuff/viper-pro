import type { SkillDetail, SkillSummary, SkillUploadPayload, SkillVersionMeta } from "./types";

export type SkillRequester = <T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown) => Promise<T>;

export function skillsClient(request: SkillRequester) {
  return {
    list: () => request<{ ok: boolean; skills: SkillSummary[] }>("GET", "/api/v1/skills"),
    get: (name: string) => request<{ ok: boolean; skill: SkillDetail }>("GET", `/api/v1/skills/${encodeURIComponent(name)}`),
    versions: (name: string) =>
      request<{ ok: boolean; name: string; versions: SkillVersionMeta[] }>("GET", `/api/v1/skills/${encodeURIComponent(name)}/versions`),
    upload: (payload: SkillUploadPayload) =>
      request<{ ok: boolean; skill: SkillDetail }>("POST", "/api/v1/skills", payload),
    importUrl: (payload: { readonly url?: string; readonly owner?: string; readonly repo?: string; readonly path?: string; readonly ref?: string; readonly name?: string }) =>
      request<{ ok: boolean; sourceUrl: string; skill: SkillDetail }>("POST", "/api/v1/skills/import", payload),
    rollback: (name: string, versionId?: string) =>
      request<{ ok: boolean; name: string; restoredVersionId: string }>("POST", `/api/v1/skills/${encodeURIComponent(name)}/rollback`, versionId ? { versionId } : {}),
    delete: (name: string) =>
      request<{ ok: boolean; deleted: string }>("DELETE", `/api/v1/skills/${encodeURIComponent(name)}`),
    reload: () =>
      request<{ ok: boolean; reloaded: boolean; skillsCount: number }>("POST", "/api/v1/mcp/reload"),
  };
}
