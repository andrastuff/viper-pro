/**
 * Client side of Viper Pro's own accounts (STANDALONE_AUTH=true, PLAN-AUTH-ONBOARDING P2): first-run setup, resumable
 * onboarding, sign-in, sign-out. Core is the source of truth (and refuses the chat API until onboarding is done).
 * Sign-in and setup go through the Next server (/api/auth/*), which keeps the session token in an HttpOnly cookie; page
 * scripts only ever see the placeholder "session", which proxy.ts swaps for the real token (see session-cookie.ts).
 */
import { TOKEN_COOKIES, readBrowserToken } from "./session";
import { updatePrefs } from "@/lib/prefs";
import type { ModelProviderId } from "@/lib/viper/types";

export type KeyState = "environment" | "saved" | "missing" | "not_required";
export interface ModelChoice { readonly id: string; readonly name: string; readonly badge?: string; readonly isCustom?: boolean }
export interface ProviderChoice {
  readonly id: ModelProviderId; readonly name: string; readonly models: readonly ModelChoice[];
  readonly customModel?: boolean; readonly requiresApiKey?: boolean; readonly disabledReason?: string;
}
export interface SetupStatus {
  readonly needsSetup: boolean;
  /** account = no owner yet (create it); continue = the owner exists but onboarding is unfinished (sign in). */
  readonly phase?: "account" | "continue";
  /** The wizard is reachable from the network: the terminal setup code must be entered (or come from the launcher). */
  readonly codeRequired?: boolean;
}
export interface PublicAccount { readonly email: string | null; readonly displayName: string; readonly role: string; readonly onboarded: boolean }
export interface OAuthSummary {
  readonly anthropic?: { readonly connected: boolean; readonly active: boolean };
  readonly gemini?: { readonly connected: boolean; readonly models?: readonly ModelChoice[] };
  readonly openai?: { readonly connected: boolean; readonly models?: readonly ModelChoice[] };
}
export interface KeySourceInfo {
  readonly active: KeyState;
  readonly hasEnv: boolean;
  readonly hasSaved: boolean;
}
export interface DetectModelsResponse {
  readonly ok: true;
  readonly models: readonly ModelChoice[];
  readonly resolvedModel?: string;
  readonly endpoint?: string;
}
export interface OnboardingState {
  readonly step: "model" | "profile" | "done";
  readonly account: PublicAccount;
  readonly suggestedName?: string;
  readonly keys?: Readonly<Record<string, KeyState>>;
  readonly keySources?: Readonly<Record<string, KeySourceInfo>>;
  readonly endpoints?: Readonly<Record<string, string>>;
  readonly oauth?: OAuthSummary;
  readonly current?: { readonly provider: string; readonly model: string; readonly effort: string };
  readonly providers?: readonly ProviderChoice[];
  readonly health?: { readonly database: string; readonly python: boolean };
  /** The active provider has an API key (false after a skipped model step until .env has one). */
  readonly modelConfigured?: boolean;
  /** Version of the risk acknowledgement the last step must accept. */
  readonly termsVersion?: string;
}
export type Failure = { readonly ok: false; readonly code: string; readonly message: string; readonly retryAfterSeconds?: number };
export type AuthResult =
  | { readonly ok: true; readonly token: string; readonly expiresAt: string | null; readonly account?: PublicAccount }
  | Failure;

const base = () => (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");
type ErrorBody = { error?: { code?: string; message?: string; retryAfterSeconds?: number } };

export function failureOf(status: number, json: ErrorBody): Failure {
  const error = json.error ?? {};
  return { ok: false, code: error.code ?? `HTTP_${status}`, message: error.message ?? "", ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}) };
}

export function toAuthResult(status: number, json: ErrorBody & { token?: string; expiresAt?: string | null; account?: PublicAccount }): AuthResult {
  if (status >= 200 && status < 300 && json.token) return { ok: true, token: json.token, expiresAt: json.expiresAt ?? null, ...(json.account ? { account: json.account } : {}) };
  return failureOf(status, json);
}

async function request<T>(method: string, path: string, token: string | null, body: unknown, fetcher: typeof fetch, url = `${base()}${path}`): Promise<{ ok: true; data: T } | Failure> {
  try {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetcher(url, { method, cache: "no-store", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const json = (await response.json().catch(() => ({}))) as T & ErrorBody;
    return response.ok ? { ok: true, data: json } : failureOf(response.status, json);
  } catch { return { ok: false, code: "UNREACHABLE", message: "" }; }
}

/**
 * null when core cannot be reached (launcher not running, still starting).
 *
 * Asks the Next server (/api/setup-status), not core directly: proxy.ts answers the same question from the same module,
 * so the wizard and the route guard can no longer disagree and bounce the browser between /chat and /setup.
 */
export async function fetchSetupStatus(fetcher: typeof fetch = fetch): Promise<SetupStatus | null> {
  const result = await request<SetupStatus>("GET", "", null, undefined, fetcher, "/api/setup-status");
  return result.ok ? result.data : null;
}

/** /api/auth/login|setup on the Next server: it sets the HttpOnly cookie and returns token "session". */
async function credential(action: "login" | "setup", body: unknown, fetcher: typeof fetch): Promise<AuthResult> {
  const result = await request<{ token?: string; expiresAt?: string | null; account?: PublicAccount }>("POST", "", null, body, fetcher, `/api/auth/${action}`);
  if (!result.ok) return result;
  const auth = toAuthResult(200, result.data);
  if (auth.ok && typeof window !== "undefined") updatePrefs({ approvalMode: "ask" });
  return auth;
}

export const submitSetup = (input: { code?: string; email: string; password: string }, fetcher: typeof fetch = fetch) => credential("setup", input, fetcher);
export const signIn = (email: string, password: string, fetcher: typeof fetch = fetch) => credential("login", { email, password }, fetcher);
export const fetchOnboarding = (token: string, fetcher: typeof fetch = fetch) => request<OnboardingState>("GET", "/api/pro/onboarding", token, undefined, fetcher);
export const saveModel = (
  token: string,
  model: { provider: string; model: string; apiKey?: string; keySource?: "environment" | "saved"; baseUrl?: string } | { skip: true },
  fetcher: typeof fetch = fetch,
) => request<{ step: string }>("POST", "/api/pro/onboarding/model", token, model, fetcher);
export const detectOnboardingModels = (
  token: string,
  input: { provider: string; apiKey?: string; keySource?: "environment" | "saved"; baseUrl?: string },
  fetcher: typeof fetch = fetch,
) => request<DetectModelsResponse>("POST", "/api/pro/onboarding/model/detect", token, input, fetcher);
export const completeOnboarding = (token: string, displayName: string, acceptedTerms: string, fetcher: typeof fetch = fetch) =>
  request<{ step: string }>("POST", "/api/pro/onboarding/complete", token, { displayName, acceptedTerms }, fetcher);

/** Revokes the session in core and removes the cookies (the Next server does both; the token never reaches JS). */
export async function signOut(_token?: string | null, fetcher: typeof fetch = fetch): Promise<void> {
  await fetcher("/api/auth/logout", { method: "POST", cache: "no-store" }).catch(() => undefined);
  if (typeof window !== "undefined") updatePrefs({ approvalMode: "ask" });
  clearSession();
}

/**
 * Does the browser still hold a session core accepts?
 *
 * `signedOut`: there is no session at all, so nothing was checked. `valid` / `rejected`: core (or its profile endpoint)
 * answered. Callers use `rejected` to drop the stale cookies and show the sign-in page once instead of navigating to a
 * chat that will bounce straight back.
 */
export type SessionCheck = "valid" | "rejected" | "signedOut";

export async function verifySession(fetcher: typeof fetch = fetch): Promise<SessionCheck> {
  const token = readBrowserToken();
  if (!token) return "signedOut";
  try {
    const response = await fetcher("/api/me", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    if (response.status === 401) return "rejected";
    return response.ok ? "valid" : "signedOut";
  } catch { return "signedOut"; }
}

/**
 * The cookies say "signed in" but core refuses the token (revoked, database reset, rotated secret). Drop the stale
 * cookies so the route guard stops letting /chat through, then the visitor lands on the sign-in page once.
 */
export async function discardStaleSession(fetcher: typeof fetch = fetch): Promise<boolean> {
  if (await verifySession(fetcher) !== "rejected") return false;
  await signOut(null, fetcher);
  return true;
}

export function storeSession(_token: string, _expiresAt: string | null): void {
  void _token;
  void _expiresAt;
}

/** Removes cookies of versions that kept the session readable by scripts. */
export function clearSession(doc: Document = document): void {
  for (const name of TOKEN_COOKIES) doc.cookie = `${name}=; path=/; max-age=0; SameSite=Strict`;
}

/** Setup code handed over by the launcher in the URL fragment (never sent to a server); removed from the address bar. */
export function takeCodeFromHash(win: Window = window): string {
  const match = /(?:^#|&)code=([A-Za-z0-9-]{4,20})/.exec(win.location.hash);
  if (match) win.history.replaceState(null, "", win.location.pathname + win.location.search);
  return match?.[1] ?? "";
}

/** Only same-origin relative paths are allowed as a post-login destination. */
export function safeNext(next: string | null): string {
  return next && /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) ? next : "/chat";
}
