/** Client of core's agent builder (/api/pro/custom-agents, owner account only). */
import { readBrowserToken } from "@/lib/auth/session";
import type { AgentTier, Result } from "./api";

export interface AgentToolChoice { readonly name: string; readonly description: string; readonly host: boolean; readonly readOnly: boolean }
export interface SubAgentChoice { readonly name: string; readonly description: string }
export interface AgentDraft {
  readonly name: string; readonly instructions: string; readonly tools: readonly string[]; readonly tier: AgentTier;
  readonly subAgents: readonly string[]; readonly openGroups: boolean;
  /** The instructions are the whole prompt, without Viper's base text. */
  readonly ownPrompt: boolean;
}
export type AgentBot = { readonly connected: false } | {
  readonly connected: true; readonly bot: { readonly username: string }; readonly chat: { readonly username?: string } | null;
  readonly allowedUsers: readonly number[]; readonly state: string; readonly lastError?: string | null;
};
export interface CustomAgent extends AgentDraft { readonly id: string; readonly createdAt: string; readonly telegram: AgentBot }
export interface AgentTemplate { readonly id: string; readonly draft: AgentDraft }
export interface AgentsView {
  readonly agents: readonly CustomAgent[]; readonly tools: readonly AgentToolChoice[]; readonly subAgents: readonly SubAgentChoice[]; readonly templates?: readonly AgentTemplate[];
}
export interface AgentFile { readonly name: string; readonly link: string }
export interface AgentMemory { readonly noteId: string; readonly text: string }
export interface AgentRun {
  /** What the agent proposed to remember; nothing is stored until someone saves it. */
  readonly memories?: readonly string[];
  readonly status: string; readonly answer: string | null; readonly question: string | null; readonly files?: readonly AgentFile[];
  readonly approvals: readonly { readonly id: string; readonly tool: string; readonly arguments: string }[];
}
export type AgentResult<T> = Result<T> & { readonly status?: number };

const base = () => `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/custom-agents`;

async function call<T>(method: string, path = "", body?: unknown): Promise<AgentResult<T>> {
  try {
    const token = readBrowserToken();
    const response = await fetch(base() + path, { method, cache: "no-store",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const json = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
    return response.ok ? { ok: true, data: json } : { ok: false, status: response.status, message: json.error?.message ?? `HTTP ${response.status}` };
  } catch { return { ok: false, message: "" }; }
}

/** A file of the agent; core fetches it with the agent's own sign-in. */
async function fetchFile(id: string, link: string): Promise<Blob | undefined> {
  try {
    const token = readBrowserToken();
    const response = await fetch(`${base()}/${id}/file?link=${encodeURIComponent(link)}`, { cache: "no-store", headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return response.ok ? await response.blob() : undefined;
  } catch { return undefined; }
}

export const customAgentsApi = {
  file: fetchFile,
  load: () => call<AgentsView>("GET"),
  save: (draft: AgentDraft, id?: string) => id ? call<CustomAgent>("PUT", `/${id}`, draft) : call<CustomAgent>("POST", "", draft),
  remove: (id: string) => call<unknown>("DELETE", `/${id}`),
  connect: (id: string, botToken: string) => call<CustomAgent>("PUT", `/${id}/telegram`, { botToken }),
  pair: (id: string) => call<{ readonly link: string }>("POST", `/${id}/telegram/pair`),
  allow: (id: string, userIds: readonly number[]) => call<CustomAgent>("PUT", `/${id}/telegram/users`, { userIds }),
  disconnect: (id: string) => call<CustomAgent>("DELETE", `/${id}/telegram`),
  send: (id: string, text: string, conversationId?: string) =>
    call<{ readonly conversationId: string; readonly runId: string }>("POST", `/${id}/messages`, { text, ...(conversationId ? { conversationId } : {}) }),
  run: (id: string, runId: string) => call<AgentRun>("GET", `/${id}/runs/${runId}`),
  answer: (id: string, runId: string, text: string) => call<{ readonly runId: string }>("POST", `/${id}/runs/${runId}/answer`, { text }),
  memories: (id: string) => call<{ readonly memories: readonly AgentMemory[] }>("GET", `/${id}/memories`),
  remember: (id: string, text: string) => call<unknown>("POST", `/${id}/memories`, { text }),
  forget: (id: string, noteId: string) => call<unknown>("DELETE", `/${id}/memories/${encodeURIComponent(noteId)}`),
  cancel: (id: string, runId: string) => call<unknown>("POST", `/${id}/runs/${runId}/cancel`),
  decide: (id: string, runId: string, approvalId: string, decision: "accept" | "reject") =>
    call<unknown>("POST", `/${id}/runs/${runId}/approvals/${approvalId}`, { decision }),
};
