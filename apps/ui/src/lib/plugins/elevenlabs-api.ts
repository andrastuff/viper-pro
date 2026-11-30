import type { Result } from "@/lib/auth/account-api";
import { failureOf } from "@/lib/auth/pro-auth";
import { readBrowserToken } from "@/lib/auth/session";

export interface ElevenLabsStatus {
  readonly connected: boolean;
  readonly source: "saved" | "env" | "none";
  readonly hasApiKey: boolean;
  readonly keyHint: string;
}

export interface SaveElevenLabsPayload {
  readonly apiKey: string;
}

const base = () => `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/integrations/elevenlabs`;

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

export const elevenLabsApi = {
  status: () => call<ElevenLabsStatus>("GET", ""),
  save: (payload: SaveElevenLabsPayload) => call<ElevenLabsStatus>("PUT", "", payload),
  disconnect: () => call<ElevenLabsStatus>("DELETE", ""),
};