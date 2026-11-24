/** Client of core's sub-agent settings API (/api/v1/agents/*, standalone Viper Pro; PLAN-SUBAGENTS P3). */
import { readBrowserToken } from "@/lib/auth/session";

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
}
export type Result<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly message: string };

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
