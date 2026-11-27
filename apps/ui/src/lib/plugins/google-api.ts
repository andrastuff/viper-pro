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
  readonly connection: { readonly connected: boolean; readonly email?: string | null; readonly services: readonly GoogleService[]; readonly connectedAt?: string };
  readonly callbackPath: string;
}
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

export const googleApi = {
  status: () => call<GoogleStatus>("GET", ""),
  saveClient: (input: ClientInput) => call<GoogleStatus>("PUT", "/client", input),
  removeClient: () => call<GoogleStatus>("DELETE", "/client"),
  authorize: (services: readonly GoogleService[]) => call<Authorization>("POST", "/authorize", { services, origin: window.location.origin }),
  /** Hosted Viper + Desktop client: the address the browser ended on after Google's consent. */
  pasteRedirect: (redirected: string) => call<GoogleStatus>("POST", "/callback", { redirected }),
  disconnect: () => call<GoogleStatus>("DELETE", "/connection"),
};

export const OAUTH_CHANNEL = "viper-google-oauth";

/**
 * Opens Google's consent in a popup and resolves with the result; null when the popup was blocked.
 * Not window.opener/postMessage: Google's sign-in pages set Cross-Origin-Opener-Policy, which cuts the popup off from
 * this window (opener becomes null, popup.closed reads true). The callback page answers on a BroadcastChannel (same
 * origin, unaffected), and the status is polled as a fallback. `cancel` stops waiting (the user closed the popup).
 */
export function consentPopup(url: string, wanted: readonly GoogleService[]): { result: Promise<{ ok: boolean; message: string }>; cancel: () => void } | null {
  const popup = window.open(url, "viper-google", "width=520,height=700");
  if (!popup) return null;
  let finish: (value: { ok: boolean; message: string }) => void = () => undefined;
  const result = new Promise<{ ok: boolean; message: string }>((resolve) => { finish = resolve; });
  const channel = new BroadcastChannel(OAUTH_CHANNEL);
  const poll = window.setInterval(() => void googleApi.status().then((status) => {
    if (status.ok && wanted.every((service) => status.data.connection.services.includes(service))) done({ ok: true, message: "" });
  }), 3000);
  const limit = window.setTimeout(() => done({ ok: false, message: "" }), 10 * 60_000);
  function done(value: { ok: boolean; message: string }) {
    channel.close(); window.clearInterval(poll); window.clearTimeout(limit); finish(value);
  }
  channel.onmessage = (event: MessageEvent<{ ok?: boolean; message?: string }>) => done({ ok: Boolean(event.data?.ok), message: String(event.data?.message ?? "") });
  return { result, cancel: () => done({ ok: false, message: "" }) };
}
