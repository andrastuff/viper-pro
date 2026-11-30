import { readBrowserToken } from "@/lib/auth/session";

export interface DreamSettings {
  contractVersion: 1; revision: number; mode: "personal"; enabled: boolean;
  model: { provider: string; model: string } | null;
  maxTokensPerRun: number;
  schedule: { timezone: string; startTime: string; endTime: string; daysOfWeek: number[]; minIdleMinutes: number };
}
export interface DreamProposal {
  candidate: { id: string; runId: string; kind: string; action: string; summary: string; revision: number; state: string; expiresAt?: string;
    relatedMemory?: { kind: "project" | "user"; id: string };
    evidence: { id: string; kind: string; observedAt: string }[] };
  rationale: string;
}
export interface DreamRun { id: string; status: string; reason: string | null; updatedAt: string }
export interface DreamDigest { runId: string; summary: string; candidateIds: string[]; finishedAt: string; modelCalls: number; tokens: number | null }
export interface DreamCursor { updatedAt: string; id: string }
export interface DreamWindow { startsAt: number; endsAt: number; key: string }
export type DreamGateStatus = { allowed: true; window: DreamWindow } | { allowed: false; reason: string };
export interface DreamEvidence { id: string; conversationId: string; text: string; observedAt: string }
export interface AuditReport {
  from: string; to: string; version: string; truncated: boolean; limitations: string;
  findings: { kind: string; count: number; total: number; sufficientSample: boolean; fingerprint: string; evidence: string[]; recommendation: string }[];
}
export interface AuditSettings extends Omit<DreamSettings, "mode" | "model"> { mode: "installation_audit" }
const auditPrefix = (operator: boolean) => operator ? "/api/pro/operator/dreaming" : "/api/pro/dreaming";

async function request<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal, operator = false): Promise<T> {
  const token = readBrowserToken();
  if (!token) throw new Error("AUTHENTICATION_REQUIRED");
  const base = (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");
  const response = await fetch(`${base}${auditPrefix(operator)}${path}`, {
    method, cache: "no-store", signal: signal ?? null,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`HTTP_${response.status}`);
  return (response.status === 204 ? undefined : await response.json()) as T;
}
const segment = encodeURIComponent;

export const dreaming = {
  workspace: (signal?: AbortSignal) => request<{ workspaceId: string }>("/workspace", "GET", undefined, signal),
  settings: (id: string, signal?: AbortSignal) => request<{ settings: DreamSettings; available: boolean; nextWindow: DreamWindow | null; status?: DreamGateStatus }>(`/settings/${segment(id)}`, "GET", undefined, signal),
  save: (id: string, settings: DreamSettings) => request<{ settings: DreamSettings }>(`/settings/${segment(id)}`, "PUT", settings),
  sources: (id: string, after?: string, signal?: AbortSignal) =>
    request<{ items: { conversationId: string }[]; next: string | null }>(`/sources/${segment(id)}?limit=50${after ? `&after=${segment(after)}` : ""}`, "GET", undefined, signal),
  grant: (id: string, conversation: string, selected: boolean) =>
    request<void>(`/sources/${segment(id)}/${segment(conversation)}`, selected ? "PUT" : "DELETE"),
  runs: (id: string, cursor?: DreamCursor, signal?: AbortSignal) =>
    request<{ items: DreamRun[]; next: DreamCursor | null }>(`/runs/${segment(id)}?limit=20${cursor ? `&updatedAt=${segment(cursor.updatedAt)}&beforeId=${segment(cursor.id)}` : ""}`, "GET", undefined, signal),
  run: (id: string, run: string, signal?: AbortSignal) =>
    request<{ run: DreamRun; digest: DreamDigest | null }>(`/runs/${segment(id)}/${segment(run)}`, "GET", undefined, signal),
  cancel: (id: string, run: string) => request<void>(`/runs/${segment(id)}/${segment(run)}/cancel`, "POST"),
  proposals: (workspace: string, run: string, signal?: AbortSignal) =>
    request<{ items: DreamProposal[] }>(`/runs/${segment(workspace)}/${segment(run)}/proposals`, "GET", undefined, signal),
  evidence: (workspace: string, item: DreamProposal, signal?: AbortSignal) =>
    request<{ items: DreamEvidence[] }>(`/runs/${segment(workspace)}/${segment(item.candidate.runId)}/proposals/${segment(item.candidate.id)}/evidence`, "GET", undefined, signal),
  review: (workspace: string, proposal: DreamProposal, action: "accept" | "reject" | "acknowledge", payload: object) =>
    request<{ proposal: DreamProposal }>(`/runs/${segment(workspace)}/${segment(proposal.candidate.runId)}/proposals/${segment(proposal.candidate.id)}/${action}`,
      "POST", { revision: proposal.candidate.revision, ...payload }),
};

export const dreamingAudit = {
  report: (signal?: AbortSignal) => request<AuditReport>("/audit", "GET", undefined, signal, true),
  candidates: (signal?: AbortSignal) => request<{ candidates: { fingerprint: string; kind: string; count: number; total: number; goal: string; status: string; acceptance: string[] }[] }>(
    "/evolution-candidates", "GET", undefined, signal, true),
  settings: (signal?: AbortSignal) => request<{ settings: AuditSettings; available: boolean }>("/settings", "GET", undefined, signal, true),
  save: (settings: AuditSettings) => request<{ settings: AuditSettings }>("/settings", "PUT", settings, undefined, true),
  runs: (signal?: AbortSignal) => request<{ items: DreamRun[] }>("/runs?limit=10", "GET", undefined, signal, true),
  run: (id: string, signal?: AbortSignal) => request<{ run: DreamRun; digest: { summary: string; finishedAt: string } | null }>(
    `/runs/${segment(id)}`, "GET", undefined, signal, true),
};
