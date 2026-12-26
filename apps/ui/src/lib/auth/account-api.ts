/**
 * Client of core's account settings API (/api/pro/account*, standalone Viper Pro). Requests carry the placeholder
 * session bearer; proxy.ts replaces it with the HttpOnly session cookie, so no token is ever readable here.
 */
import {
  failureOf,
  type DetectModelsResponse,
  type Failure,
  type KeySourceInfo,
  type KeyState,
  type OAuthSummary,
  type ProviderChoice,
  type PublicAccount,
} from "./pro-auth";
import { readBrowserToken } from "./session";
import type { ApprovalMode } from "@/lib/prefs";

export type { DetectModelsResponse, KeySourceInfo, KeyState, OAuthSummary } from "./pro-auth";
export type KeySource = "environment" | "saved";
export interface AccountView {
  readonly account: PublicAccount;
  readonly terms: { readonly version: string; readonly accepted: boolean; readonly acceptedAt: string | null };
  readonly model: {
    readonly current: { readonly provider: string; readonly model: string; readonly effort: string };
    readonly configured: boolean;
    readonly keys: Readonly<Record<string, KeyState>>;
    readonly keySources?: Readonly<Record<string, KeySourceInfo>>;
    readonly endpoints?: Readonly<Record<string, string>>;
    readonly oauth?: OAuthSummary;
    readonly providers: readonly ProviderChoice[];
    readonly efforts: readonly { readonly id: string; readonly name: string }[];
  };
  readonly about: { readonly database: string; readonly python: boolean };
}
export interface ApiToken { readonly id: string; readonly label: string | null; readonly createdAt: string; readonly lastUsedAt: string | null }
export interface BrowserSession extends ApiToken { readonly current: boolean }
export type Result<T> = { readonly ok: true; readonly data: T } | Failure;
interface ApprovalModeView { readonly mode: ApprovalMode; readonly configured: boolean }

const base = () => (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Result<T>> {
  try {
    const token = readBrowserToken();
    const response = await fetch(`${base()}/api/pro/account${path}`, {
      method, cache: "no-store",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
    if (response.status === 204) return { ok: true, data: undefined as T };
    const json = (await response.json().catch(() => ({}))) as T & Parameters<typeof failureOf>[1];
    return response.ok ? { ok: true, data: json } : failureOf(response.status, json);
  } catch { return { ok: false, code: "UNREACHABLE", message: "" }; }
}

export const accountApi = {
  load: () => call<AccountView>("GET", ""),
  rename: (displayName: string) => call<{ account: PublicAccount }>("PATCH", "", { displayName }),
  changePassword: (currentPassword: string, newPassword: string) => call<{ changed: true }>("POST", "/password", { currentPassword, newPassword }),
  tokens: () => call<{ tokens: ApiToken[] }>("GET", "/tokens"),
  createToken: (label: string) => call<{ token: string; label: string }>("POST", "/tokens", { label }),
  revokeToken: (id: string) => call<void>("DELETE", `/tokens/${encodeURIComponent(id)}`),
  sessions: () => call<{ sessions: BrowserSession[] }>("GET", "/sessions"),
  revokeSession: (id: string) => call<void>("DELETE", `/sessions/${encodeURIComponent(id)}`),
  revokeOtherSessions: () => call<{ revoked: number }>("POST", "/sessions/revoke-others", {}),
  acceptTerms: (version: string) => call<{ terms: { accepted: true } }>("POST", "/terms", { version }),
  approvalMode: () => call<ApprovalModeView>("GET", "/approval-mode", undefined, AbortSignal.timeout(6_000)),
  setApprovalMode: (mode: ApprovalMode, initialize = false) =>
    call<ApprovalModeView>("PUT", "/approval-mode", { mode, ...(initialize ? { initialize: true } : {}) }, AbortSignal.timeout(6_000)),
  checkApproval: (input: { arguments: unknown; tool: unknown }) =>
    call<{ auto: boolean }>("POST", "/approval-mode/check", input, AbortSignal.timeout(6_000)),
  saveModel: (input: {
    provider: string;
    model: string;
    effort?: string;
    apiKey?: string;
    keySource?: KeySource;
    baseUrl?: string;
    keyOnly?: true;
  }) => call<{
    current: AccountView["model"]["current"];
    resolvedModel?: string;
    keys?: Readonly<Record<string, KeyState>>;
    keySources?: Readonly<Record<string, KeySourceInfo>>;
  }>("POST", "/model", input),
  detectModels: (input: {
    provider: string;
    apiKey?: string;
    keySource?: KeySource;
    baseUrl?: string;
  }) => call<DetectModelsResponse>("POST", "/model/detect", input),
};
