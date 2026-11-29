import type { Result } from "@/lib/auth/account-api";
import { failureOf } from "@/lib/auth/pro-auth";
import { readBrowserToken } from "@/lib/auth/session";

export interface GitHubStatus {
  readonly connected: boolean;
  readonly authType?: "pat" | "gh_cli" | "oauth";
  readonly user?: { readonly login: string; readonly name?: string };
  readonly scopes?: readonly string[];
  readonly connectedAt?: string;
  readonly localGhAvailable: boolean;
  readonly localGhUser?: string;
  /** The server has a GitHub OAuth App set up, so "Sign in with GitHub" is possible. */
  readonly oauthAvailable?: boolean;
}

export type GitHubConnectBody = { readonly token: string } | { readonly useLocalGh: true };

const base = () => `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/integrations/github`;

async function call<T>(method: string, path: string, body?: unknown): Promise<Result<T>> {
  try {
    const token = readBrowserToken();
    const response = await fetch(`${base()}${path}`, {
      method,
      cache: "no-store",
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await response.json().catch(() => ({}))) as T & Parameters<typeof failureOf>[1];
    return response.ok ? { ok: true, data: json } : failureOf(response.status, json);
  } catch {
    return { ok: false, code: "UNREACHABLE", message: "Tidak dapat menghubungi server Viper." };
  }
}

export const githubApi = {
  status: () => call<GitHubStatus>("GET", ""),
  connect: (body: GitHubConnectBody) => call<{ ok: true }>("POST", "/connect", body),
  disconnect: () => call<{ ok: true }>("POST", "/disconnect", {}),
  oauthAuthorize: () => call<{ authUrl: string; redirectUri: string }>("POST", "/oauth/authorize", { origin: window.location.origin }),
};

export const GITHUB_OAUTH_CHANNEL = "viper-github-oauth";

/**
 * Opens GitHub's login in a popup and resolves with the outcome (null when the popup was blocked). The callback page
 * answers on a BroadcastChannel (same origin; github.com's own pages cut window.opener); the status is polled as a
 * fallback. `cancel` stops waiting.
 */
export function githubLoginPopup(url: string): { result: Promise<{ ok: boolean; message: string }>; cancel: () => void } | null {
  const popup = window.open(url, "viper-github", "width=560,height=740");
  if (!popup) return null;
  let finish: (value: { ok: boolean; message: string }) => void = () => undefined;
  const result = new Promise<{ ok: boolean; message: string }>((resolve) => { finish = resolve; });
  const channel = new BroadcastChannel(GITHUB_OAUTH_CHANNEL);
  const poll = window.setInterval(() => void githubApi.status().then((status) => { if (status.ok && status.data.connected && status.data.authType === "oauth") done({ ok: true, message: "" }); }), 3000);
  const limit = window.setTimeout(() => done({ ok: false, message: "" }), 10 * 60_000);
  function done(value: { ok: boolean; message: string }) { channel.close(); window.clearInterval(poll); window.clearTimeout(limit); finish(value); }
  channel.onmessage = (event: MessageEvent<{ ok?: boolean; message?: string }>) => done({ ok: Boolean(event.data?.ok), message: String(event.data?.message ?? "") });
  return { result, cancel: () => done({ ok: false, message: "" }) };
}
