import { failureOf } from "@/lib/auth/pro-auth";
import type { Result } from "@/lib/auth/account-api";
import { readBrowserToken } from "@/lib/auth/session";

export type AntigravityStatus = {
  readonly credentialSaved: boolean;
  readonly email?: string;
  readonly attempt?: "idle" | "waiting" | "connected" | "failed";
  readonly url?: string;
  readonly models?: readonly string[];
  readonly modelQuotas?: Readonly<Record<string, { readonly remainingPercent?: number; readonly resetAt?: number }>>;
};

async function call(method: string, path = ""): Promise<Result<AntigravityStatus>> {
  try {
    const base = (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");
    const token = readBrowserToken();
    const response = await fetch(`${base}/api/pro/integrations/antigravity${path}`, {
      method, cache: "no-store", headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const json = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, data: json as AntigravityStatus } : failureOf(response.status, json);
  } catch { return { ok: false, code: "UNREACHABLE", message: "" }; }
}

export const antigravityApi = {
  status: () => call("GET"),
  connect: () => call("POST", "/connect-local"),
  connectBrowser: () => call("POST", "/connect"),
  disconnect: () => call("POST", "/disconnect"),
};
