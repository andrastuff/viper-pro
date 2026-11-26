import type { Result } from "@/lib/auth/account-api";
import { failureOf } from "@/lib/auth/pro-auth";
import { readBrowserToken } from "@/lib/auth/session";

export interface EmailStatus {
  readonly connected: boolean;
  readonly source: "saved" | "env" | "none";
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly user: string;
  readonly from: string;
  readonly defaultRecipient: string;
  readonly hasPassword: boolean;
}

export interface SaveEmailPayload {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly user: string;
  readonly pass?: string;
  readonly from: string;
  readonly defaultRecipient?: string;
}

const base = () => `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/integrations/email`;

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

export const emailApi = {
  status: () => call<EmailStatus>("GET", ""),
  save: (payload: SaveEmailPayload) => call<EmailStatus>("PUT", "", payload),
  test: (to?: string) => call<{ sent: true; to: string }>("POST", "/test", to ? { to } : {}),
  disconnect: () => call<EmailStatus>("DELETE", ""),
};
