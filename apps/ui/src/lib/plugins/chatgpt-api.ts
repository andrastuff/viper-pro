import { failureOf } from "@/lib/auth/pro-auth";
import type { Result } from "@/lib/auth/account-api";
import { readBrowserToken } from "@/lib/auth/session";

export interface ChatGptStatus { readonly connected: boolean; readonly email?: string; readonly welcomePending?: boolean; readonly attempt: "idle" | "waiting" | "connected" | "failed" }

async function call<T>(method: string, path = ""): Promise<Result<T>> {
  try {
    const base = (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");
    const token = readBrowserToken();
    const response = await fetch(`${base}/api/pro/integrations/chatgpt${path}`, {
      method, cache: "no-store", headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const json = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, data: json as T } : failureOf(response.status, json);
  } catch { return { ok: false, code: "UNREACHABLE", message: "" }; }
}

export const chatGptApi = {
  status: () => call<ChatGptStatus>("GET"),
  connect: () => call<{ url: string }>("POST", "/connect"),
  disconnect: () => call<{ revoked: boolean }>("POST", "/disconnect"),
  acknowledgeWelcome: () => call<{ ok: true }>("POST", "/welcome"),
};
