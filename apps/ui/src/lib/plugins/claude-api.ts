/**
 * Plugins → Claude Pro & Claude Code Integration.
 * Talks to /api/pro/integrations/claude.
 */
import { failureOf } from "@/lib/auth/pro-auth";
import type { Result } from "@/lib/auth/account-api";
import { readBrowserToken } from "@/lib/auth/session";

export interface ClaudeModelItem {
  readonly id: string;
  readonly name: string;
  readonly badge?: string;
  readonly description: string;
}

export type ClaudeAuthMode = "claude_pro" | "api_key";

export interface ClaudeStatus {
  readonly connected: boolean;
  readonly proConnected: boolean;
  readonly hasEnvApiKey?: boolean;
  readonly authMode?: ClaudeAuthMode;
  readonly activeAuthSource?: ClaudeAuthMode | "none";
  readonly subscriptionType?: string;
  readonly source?: "keychain" | "file" | "manual";
  readonly detected: boolean;
  readonly detectedSource?: "keychain" | "file";
  readonly detectedSubscription?: string;
  readonly authUrl?: string;
  readonly models: readonly ClaudeModelItem[];
  readonly activeModel?: string;
  readonly mcpConnected: boolean;
  readonly mcpConfigPath: string;
  readonly launcherPath: string;
  readonly toolsCount: number;
  readonly workspaceRoot: string;
}

const base = () => `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/integrations/claude`;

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
    return { ok: false, code: "UNREACHABLE", message: "" };
  }
}

export const claudeApi = {
  status: () => call<ClaudeStatus>("GET", ""),
  connectPro: (codeOrToken?: string, mode?: ClaudeAuthMode) =>
    call<ClaudeStatus>("POST", "/connect-pro", {
      ...(codeOrToken ? { code: codeOrToken, token: codeOrToken } : {}),
      ...(mode ? { mode } : {}),
    }),
  switchAuth: (mode: ClaudeAuthMode) =>
    call<ClaudeStatus>("POST", "/switch-auth", { mode }),
  disconnect: () => call<ClaudeStatus>("POST", "/disconnect"),
  activateModel: (model = "claude-sonnet-5-5") =>
    call<{ ok: boolean; activeModel: string }>("POST", "/activate-model", { model }),
};
