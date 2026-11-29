/**
 * Settings → Plugins → Google (bring your own OAuth client). Same transport as the account API: the placeholder
 * session bearer is replaced by the HttpOnly session cookie in proxy.ts.
 */
import { failureOf } from "@/lib/auth/pro-auth";
import type { Result } from "@/lib/auth/account-api";
import { readBrowserToken } from "@/lib/auth/session";

export const GOOGLE_SERVICES = ["gmail", "calendar", "contacts", "drive", "sheets", "docs"] as const;
export type GoogleService = (typeof GOOGLE_SERVICES)[number];
export interface GoogleStatus {
  readonly client: { readonly configured: boolean; readonly type?: "desktop" | "web"; readonly clientId?: string; readonly rawClientId?: string;
    /** Set by the administrator in the server environment: nothing to set up, and it cannot be removed here. */
    readonly shared?: boolean };
  /** The default account (kept for older callers); `accounts` lists every connected Google account. */
  readonly connection: { readonly connected: boolean; readonly email?: string | null; readonly services: readonly GoogleService[]; readonly connectedAt?: string };
  readonly accounts: readonly GoogleAccount[];
  readonly callbackPath: string;
}
export interface GoogleAccount { readonly email: string | null; readonly services: readonly GoogleService[]; readonly connectedAt: string; readonly isDefault: boolean }
export interface Authorization { readonly authUrl: string; readonly redirectUri: string; readonly mode: "redirect" | "paste" }
export type ClientInput = { readonly json: string } | { readonly clientId: string; readonly clientSecret: string; readonly type: "desktop" | "web" };

const base = () => `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/integrations/google`;

async function call<T>(method: string, path: string, body?: unknown): Promise<Result<T>> {
  try {
    const token = readBrowserToken();
    const response = await fetch(`${base()}${path}`, { method, cache: "no-store",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const json = (await response.json().catch(() => ({}))) as T & Parameters<typeof failureOf>[1];
    return response.ok ? { ok: true, data: json } : failureOf(response.status, json);
  } catch { return { ok: false, code: "UNREACHABLE", message: "" }; }
}

/** True once any account was added or re-authorized since `before` (a snapshot of email → connectedAt). */
export const signedInSince = (before: Readonly<Record<string, string>>) => (status: GoogleStatus) =>
  status.accounts.some((account) => before[account.email ?? ""] !== account.connectedAt);
export const snapshotAccounts = (status: GoogleStatus): Record<string, string> =>
  Object.fromEntries(status.accounts.map((account) => [account.email ?? "", account.connectedAt]));

/**
 * A core that has not been restarted since multi-account support answers without `accounts`; read its single
 * connection as a one-account list so the UI never crashes on an older server.
 */
export function withAccounts(status: GoogleStatus): GoogleStatus {
  if (Array.isArray(status.accounts)) return status;
  const { connection } = status;
  return { ...status, accounts: connection?.connected
    ? [{ email: connection.email ?? null, services: connection.services ?? [], connectedAt: connection.connectedAt ?? "", isDefault: true }] : [] };
}
async function statusCall(method: string, path: string, body?: unknown): Promise<Result<GoogleStatus>> {
  const result = await call<GoogleStatus>(method, path, body);
  return result.ok ? { ok: true, data: withAccounts(result.data) } : result;
}

export const googleApi = {
  status: () => statusCall("GET", ""),
  saveClient: (input: ClientInput) => statusCall("PUT", "/client", input),
  removeClient: () => statusCall("DELETE", "/client"),
  authorize: (services: readonly GoogleService[]) => call<Authorization>("POST", "/authorize", { services, origin: window.location.origin }),
  /** Hosted Viper + Desktop client: the address the browser ended on after Google's consent. */
  pasteRedirect: (redirected: string) => statusCall("POST", "/callback", { redirected }),
  /** One account by email, or every account when no email is given. */
  disconnect: (email?: string) => statusCall("DELETE", `/connection${email ? `?email=${encodeURIComponent(email)}` : ""}`),
  setDefault: (email: string) => statusCall("PUT", "/default", { email }),
};

export const OAUTH_CHANNEL = "viper-google-oauth";

/**
 * Opens Google's consent in a popup and resolves with the result; null when the popup was blocked.
 * Not window.opener/postMessage: Google's sign-in pages set Cross-Origin-Opener-Policy, which cuts the popup off from
 * this window (opener becomes null, popup.closed reads true). The callback page answers on a BroadcastChannel (same
 * origin, unaffected), and the status is polled as a fallback (`isDone` says when the new sign-in shows up). `cancel` stops waiting (the user closed the popup).
 */
export function consentPopup(url: string, isDone: (status: GoogleStatus) => boolean): { result: Promise<{ ok: boolean; message: string }>; cancel: () => void } | null {
  const popup = window.open(url, "viper-google", "width=520,height=700");
  if (!popup) return null;
  let finish: (value: { ok: boolean; message: string }) => void = () => undefined;
  const result = new Promise<{ ok: boolean; message: string }>((resolve) => { finish = resolve; });
  const channel = new BroadcastChannel(OAUTH_CHANNEL);
  const poll = window.setInterval(() => void googleApi.status().then((status) => {
    if (status.ok && isDone(status.data)) done({ ok: true, message: "" });
  }), 3000);
  const limit = window.setTimeout(() => done({ ok: false, message: "" }), 10 * 60_000);
  function done(value: { ok: boolean; message: string }) {
    channel.close(); window.clearInterval(poll); window.clearTimeout(limit); finish(value);
  }
  channel.onmessage = (event: MessageEvent<{ ok?: boolean; message?: string }>) => done({ ok: Boolean(event.data?.ok), message: String(event.data?.message ?? "") });
  return { result, cancel: () => done({ ok: false, message: "" }) };
}
