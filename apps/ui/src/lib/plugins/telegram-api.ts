/**
 * Plugins → Telegram (PLAN-CHANNELS): every user connects their own bot. Same transport as google-api.ts: the
 * placeholder session bearer is replaced by the HttpOnly session cookie in proxy.ts.
 */
import { failureOf } from "@/lib/auth/pro-auth";
import type { Result } from "@/lib/auth/account-api";
import { readBrowserToken } from "@/lib/auth/session";

export type BotState = "running" | "stopped" | "token_revoked" | "conflict" | "error";
export type TelegramStatus =
  | { readonly enabled: boolean; readonly connected: false }
  | {
    readonly enabled: boolean; readonly connected: true; readonly bot: { readonly id: number; readonly username: string };
    readonly connectedAt: string; readonly chat: { readonly username: string | null; readonly pairedAt: string } | null;
    readonly paused: boolean; readonly state: BotState; readonly lastError: string | null;
  };
export interface Pairing { readonly code: string; readonly link: string; readonly expiresAt: string }

const base = () => `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/integrations/telegram`;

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

export const telegramApi = {
  status: () => call<TelegramStatus>("GET", ""),
  connect: (botToken: string) => call<TelegramStatus>("PUT", "", { botToken: botToken.trim() }),
  pair: () => call<Pairing>("POST", "/pair"),
  pause: () => call<TelegramStatus>("POST", "/pause"),
  resume: () => call<TelegramStatus>("POST", "/resume"),
  test: () => call<{ sent: boolean }>("POST", "/test"),
  disconnect: () => call<TelegramStatus>("DELETE", ""),
};

/** Same format the server checks (123456:ABC...), so obvious paste mistakes are caught before a request. */
export const looksLikeBotToken = (value: string) => /^\d{3,20}:[A-Za-z0-9_-]{20,}$/.test(value.trim());
