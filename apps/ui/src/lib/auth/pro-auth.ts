/**
 * Client side of Viper Pro's own accounts (STANDALONE_AUTH=true, PLAN-AUTH-ONBOARDING P2): first-run setup, sign-in,
 * sign-out. Core is the source of truth; the browser only keeps the session token in the APP_TOKEN cookie that the
 * chat client already sends as a Bearer token.
 */
import { TOKEN_COOKIES } from "./session";

export interface ModelChoice { readonly id: string; readonly name: string; readonly badge?: string }
export interface ProviderChoice { readonly id: "anthropic" | "gemini" | "openai"; readonly name: string; readonly models: readonly ModelChoice[] }
export interface SetupStatus {
  readonly needsSetup: boolean;
  /** The wizard is reachable from the network: the terminal setup code must be entered (or come from the launcher). */
  readonly codeRequired?: boolean;
  /** This computer's account name, offered as the owner name (local-only setup). */
  readonly suggestedName?: string;
  readonly keys?: Readonly<Record<string, "environment" | "saved" | "missing">>;
  readonly current?: { readonly provider: string; readonly model: string; readonly effort: string };
  readonly providers?: readonly ProviderChoice[];
  readonly health?: { readonly database: string; readonly python: boolean };
}
export interface SetupInput {
  readonly code?: string; readonly username: string; readonly displayName: string; readonly password: string;
  readonly model: { readonly provider: string; readonly model: string; readonly apiKey?: string };
}
export type AuthResult =
  | { readonly ok: true; readonly token: string; readonly expiresAt: string | null }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly retryAfterSeconds?: number };

const base = () => (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");

/** null when core cannot be reached (launcher not running, still starting). */
export async function fetchSetupStatus(fetcher: typeof fetch = fetch): Promise<SetupStatus | null> {
  try {
    const response = await fetcher(`${base()}/api/pro/setup/status`, { cache: "no-store" });
    return response.ok ? ((await response.json()) as SetupStatus) : null;
  } catch { return null; }
}

type AuthBody = { token?: string; expiresAt?: string | null; error?: { code?: string; message?: string; retryAfterSeconds?: number } };

export function toAuthResult(status: number, json: AuthBody): AuthResult {
  if (status >= 200 && status < 300 && json.token) return { ok: true, token: json.token, expiresAt: json.expiresAt ?? null };
  const error = json.error ?? {};
  return { ok: false, code: error.code ?? `HTTP_${status}`, message: error.message ?? "",
    ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}) };
}

async function post(path: string, body: unknown, fetcher: typeof fetch): Promise<AuthResult> {
  try {
    const response = await fetcher(`${base()}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return toAuthResult(response.status, (await response.json().catch(() => ({}))) as AuthBody);
  } catch { return { ok: false, code: "UNREACHABLE", message: "" }; }
}

export const submitSetup = (input: SetupInput, fetcher: typeof fetch = fetch) => post("/api/pro/setup", input, fetcher);
export const signIn = (username: string, password: string, fetcher: typeof fetch = fetch) => post("/api/pro/auth/login", { username, password }, fetcher);

export async function signOut(token: string | null, fetcher: typeof fetch = fetch): Promise<void> {
  if (token) await fetcher(`${base()}/api/pro/auth/logout`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
  clearSession();
}

/** Session cookie read by the chat client (not HttpOnly for that reason; SameSite=Strict, Secure on https). */
export function storeSession(token: string, expiresAt: string | null, doc: Document = document): void {
  const maxAge = expiresAt ? Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)) : 30 * 24 * 3600;
  const secure = doc.location?.protocol === "https:" ? "; Secure" : "";
  doc.cookie = `${TOKEN_COOKIES[0]}=${encodeURIComponent(token)}; path=/; max-age=${maxAge}; SameSite=Strict${secure}`;
}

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
