/** Client of core's sub-agent settings API (/api/v1/agents/*, standalone Viper Pro; PLAN-SUBAGENTS P3). */
import { readBrowserToken } from "@/lib/auth/session";
import type { PartialKind } from "@/lib/chat/partial-label";

export type AgentTier = "fast" | "balanced" | "deep" | "parent";
export interface AgentProfile {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly tier: AgentTier;
  readonly tools?: readonly string[];
  readonly writes?: boolean;
}
export interface ProfilesView {
  readonly enabled: boolean;
  readonly builtin: readonly AgentProfile[];
  readonly custom: readonly AgentProfile[];
  /** Profiles shipped by skills (agent.json); read-only here, edited in the skill. */
  readonly skills?: readonly (AgentProfile & { readonly skill: string })[];
  readonly tools: readonly string[];
}
export interface ProfileMetric {
  readonly profile: string;
  readonly runs: number;
  readonly completed: number;
  readonly unsuccessful: number;
  readonly successRate: number;
  readonly avgTokens: number | null;
  /** Partial runs by reason; none of them counts as completed. Absent on an older core. */
  readonly partial?: Readonly<Record<PartialKind, number>>;
}
export type Result<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly message: string };

export interface PersistentAgent {
  readonly id: string; readonly name: string; readonly instructions: string; readonly revision: number;
}
export interface AgentTask {
  readonly id: string; readonly agentId: string; readonly status: string; readonly dueAt: string; readonly title: string;
  readonly sourceId: string | null; readonly runId: string | null;
  /** Why a partial task is partial; absent on an older core. */
  readonly partialKind?: PartialKind | null;
}
export type NotifyChannel = "none" | "telegram" | "email" | "both";
export interface AgentSchedule {
  readonly id: string;
  readonly agentId: string;
  readonly name: string;
  readonly prompt: string;
  readonly intervalMinutes: number;
  readonly nextRunAt: string;
  readonly lastRunAt: string | null;
  readonly notifyChannel: NotifyChannel;
  readonly notifyTarget: string | null;
  readonly enabled: boolean;
}

const base = () => (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");

async function call<T>(method: string, path: string, body?: unknown): Promise<Result<T>> {
  try {
    const token = readBrowserToken();
    const response = await fetch(`${base()}/api/v1/agents${path}`, {
      method, cache: "no-store",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
    return response.ok ? { ok: true, data: json } : { ok: false, message: json.error?.message ?? `HTTP ${response.status}` };
  } catch { return { ok: false, message: "" }; }
}

export const agentsApi = {
  profiles: () => call<ProfilesView>("GET", "/profiles"),
  saveCustom: (profiles: readonly AgentProfile[]) => call<{ custom: AgentProfile[] }>("PUT", "/profiles", { profiles }),
  metrics: () => call<{ profiles: ProfileMetric[] }>("GET", "/metrics"),
};

const permanent = "/persistent";
export const MAX_AGENT_TASK_LENGTH = 6000;

export function newTaskRequestId() {
  // getRandomValues is also available over HTTP on a private network.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export const permanentAgentsApi = {
  list: () => call<{ agents: PersistentAgent[] }>("GET", permanent),
  save: (input: { name: string; instructions: string }, agent?: PersistentAgent) => agent
    ? call<PersistentAgent>("PUT", `${permanent}/${agent.id}`, { ...input, revision: agent.revision })
    : call<PersistentAgent>("POST", permanent, input),
  tasks: (id: string) => call<{ tasks: AgentTask[] }>("GET", `${permanent}/${id}/tasks`),
  send: (id: string, input: { requestId: string; prompt: string; dueAt?: string; sourceId?: string }) =>
    call<AgentTask>("POST", `${permanent}/${id}/tasks`, input),
  result: (task: string) => call<AgentTask & { answer: string | null }>("GET", `${permanent}/tasks/${task}`),
  cancel: (task: string) => call<void>("POST", `${permanent}/tasks/${task}/cancel`),
  listSchedules: (id: string) => call<{ schedules: AgentSchedule[] }>("GET", `${permanent}/${id}/schedules`),
  createSchedule: (id: string, input: {
    name: string; prompt: string; intervalMinutes: number; notifyChannel?: NotifyChannel; notifyTarget?: string;
  }) => call<AgentSchedule>("POST", `${permanent}/${id}/schedules`, input),
  toggleSchedule: (scheduleId: string, enabled: boolean) =>
    call<AgentSchedule>("PATCH", `${permanent}/schedules/${scheduleId}`, { enabled }),
  deleteSchedule: (scheduleId: string) => call<void>("DELETE", `${permanent}/schedules/${scheduleId}`),
};
