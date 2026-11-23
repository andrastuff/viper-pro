import type { SkillDetail, SkillSummary, SkillUploadPayload } from "./types";

export type SkillRequester = <T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown) => Promise<T>;

export function skillsClient(request: SkillRequester) {
  return {
    list: () => request<{ ok: boolean; skills: SkillSummary[] }>("GET", "/api/v1/skills"),
    get: (name: string) => request<{ ok: boolean; skill: SkillDetail }>("GET", `/api/v1/skills/${encodeURIComponent(name)}`),
    upload: (payload: SkillUploadPayload) =>
      request<{ ok: boolean; skill: SkillDetail }>("POST", "/api/v1/skills", payload),
    delete: (name: string) =>
      request<{ ok: boolean; deleted: string }>("DELETE", `/api/v1/skills/${encodeURIComponent(name)}`),
    reload: () =>
      request<{ ok: boolean; reloaded: boolean; skillsCount: number }>("POST", "/api/v1/mcp/reload"),
  };
}
