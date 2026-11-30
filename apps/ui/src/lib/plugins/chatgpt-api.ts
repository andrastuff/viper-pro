import { failureOf } from "@/lib/auth/pro-auth";
import type { Result } from "@/lib/auth/account-api";
import { readBrowserToken } from "@/lib/auth/session";

export interface ChatGptStatus { readonly connected: boolean; readonly email?: string; readonly welcomePending?: boolean; readonly attempt: "idle" | "waiting" | "connected" | "failed";
  readonly activeConnection?: string; readonly connections?: readonly { readonly id: string; readonly label: string; readonly connected: boolean }[] }

async function call<T>(method: string, path = "", body?: object): Promise<Result<T>> {
  try {
    const base = (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");
    const token = readBrowserToken();
    const response = await fetch(`${base}/api/pro/integrations/chatgpt${path}`, {
      method, cache: "no-store", headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, data: json as T } : failureOf(response.status, json);
  } catch { return { ok: false, code: "UNREACHABLE", message: "" }; }
}

export const chatGptApi = {
  status: () => call<ChatGptStatus>("GET"),
  connect: (add = false, label = "") => call<{ url: string }>("POST", "/connect", { add, label }),
  select: (id: string) => call<{ ok: true }>("POST", "/select", { id }),
  cancel: () => call<{ cancelled: boolean }>("POST", "/cancel"),
  disconnect: () => call<{ revoked: boolean }>("POST", "/disconnect"),
  acknowledgeWelcome: () => call<{ ok: true }>("POST", "/welcome"),
};
