import { failureOf } from "@/lib/auth/pro-auth";
import type { Result } from "@/lib/auth/account-api";
import { readBrowserToken } from "@/lib/auth/session";

export interface ExternalMcpServerItem {
  readonly id: string;
  readonly url: string;
  readonly enabled: boolean;
  readonly roles: readonly ("owner" | "user")[];
  /** Every tool of the server is offered (standard connector); otherwise an explicit list of allowCount tools. */
  readonly allowAll?: boolean;
  readonly allowCount: number;
  readonly denyCount: number;
  /** Tools the owner switched off. */
  readonly deny?: readonly string[];
  readonly readOnlyCount: number;
  readonly authKind: "none" | "google";
  readonly authServices: readonly string[];
  readonly authorizationReady: boolean;
}

export interface McpHubStatus {
  readonly configPath: string;
  readonly servers: readonly ExternalMcpServerItem[];
}

const base = () => `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/integrations/mcp`;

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

export interface SaveMcpServerInput {
  readonly id: string;
  readonly url: string;
  /** Omitted: every tool the server lists (standard). */
  readonly allow?: readonly string[];
  readonly readOnly?: readonly string[];
  readonly roles?: readonly ("owner" | "user")[];
  readonly authKind?: "none" | "google";
  readonly authServices?: readonly string[];
}

/** A tool as the server lists it, with what Viper does with it. */
export interface McpToolItem {
  readonly name: string; readonly title?: string; readonly description?: string;
  readonly readOnly: boolean; readonly destructive: boolean; readonly enabled: boolean;
  /** auto: runs without approval (server marks it read-only); ask: asks first. */
  readonly approval: "auto" | "ask";
}
export interface McpToolList {
  readonly id: string; readonly ok: boolean; readonly code?: "auth_required" | "unreachable"; readonly message?: string;
  readonly tools: readonly McpToolItem[];
}

export const mcpApi = {
  status: () => call<McpHubStatus>("GET", ""),
  toggle: (id: string, enabled: boolean) => call<McpHubStatus>("POST", "/toggle", { id, enabled }),
  save: (input: SaveMcpServerInput) => call<McpHubStatus>("POST", "/save", input),
  remove: (id: string) => call<McpHubStatus>("POST", "/remove", { id }),
  reload: () => call<McpHubStatus>("POST", "/reload"),
  tools: (id: string) => call<McpToolList>("GET", `/tools?id=${encodeURIComponent(id)}`),
  setDisabledTools: (id: string, deny: readonly string[]) => call<McpHubStatus>("POST", "/tools", { id, deny }),
};
