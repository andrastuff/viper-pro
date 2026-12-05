import type { TrustedScope } from "viper-engine";
import type { ChatGptCredentialStore, PlanCredential } from "./token-store.js";
import { rejectedRefresh } from "../oauth-refresh-error.js";

type Store = Pick<ChatGptCredentialStore, "load" | "save" | "remove">;
const scopeKey = (scope: TrustedScope) => JSON.stringify([scope.actorId, scope.appId, scope.tenantId ?? null]);

/** Serialize refresh-token rotation per scope within the singleton Viper host. */
export class ChatGptTokens {
  private readonly pending = new Map<string, Promise<string | null>>();
  private readonly disconnecting = new Set<string>();
  constructor(private readonly store: Store, private readonly fetcher: typeof fetch = fetch) {}

  async access(scope: TrustedScope): Promise<string | null> {
    const key = scopeKey(scope), current = this.pending.get(key);
    if (this.disconnecting.has(key)) return null;
    if (current) return current;
    const operation = this.resolve(scope).finally(() => this.pending.delete(key));
    this.pending.set(key, operation);
    return operation;
  }

  async disconnect(scope: TrustedScope): Promise<boolean> {
    return this.exclusive(scope, async () => {
      const credential = await this.store.load(scope);
      const revoked = credential ? await revoke(credential, this.fetcher) : true;
      await this.store.remove(scope);
      return revoked;
    });
  }

  async exclusive<T>(scope: TrustedScope, action: () => Promise<T>): Promise<T> {
    const key = scopeKey(scope);
    if (this.disconnecting.has(key)) throw new Error("ChatGPT connection change in progress");
    this.disconnecting.add(key);
    try {
      await this.pending.get(key)?.catch(() => undefined);
      return await action();
    } finally { this.disconnecting.delete(key); }
  }

  private async resolve(scope: TrustedScope): Promise<string | null> {
    const credential = await this.store.load(scope);
    if (!credential) return null;
    if (credential.expiresAt > Date.now() + 60000) return credential.accessToken;
    const next = await refresh(credential, this.fetcher);
    await this.store.save(scope, next);
    return next.accessToken;
  }
}

async function revoke(credential: PlanCredential, fetcher: typeof fetch) {
  try {
    const body = new URLSearchParams({ token: credential.refreshToken, token_type_hint: "refresh_token", client_id: credential.clientId });
    const response = await fetcher("https://auth.openai.com/api/accounts/oauth/revoke", { method: "POST", body,
      redirect: "error", signal: AbortSignal.timeout(15000) });
    return response.ok;
  } catch { return false; }
}

async function refresh(credential: PlanCredential, fetcher: typeof fetch): Promise<PlanCredential> {
  const body = new URLSearchParams({ grant_type: "refresh_token", client_id: credential.clientId,
    refresh_token: credential.refreshToken, resource: "https://api.openai.com/v1" });
  const response = await fetcher("https://auth.openai.com/api/accounts/oauth/token", { method: "POST", body,
    redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    if (await rejectedRefresh(response)) throw new Error("ChatGPT plan not connected: refresh rejected");
    throw new Error(`ChatGPT refresh failed (HTTP ${response.status})`);
  }
  const value: unknown = await response.json();
  if (!value || typeof value !== "object") throw new Error("Invalid ChatGPT refresh response");
  const data = value as Record<string, unknown>;
  if (!validRefresh(data)) throw new Error("Invalid ChatGPT refresh response");
  return { ...credential, accessToken: data.access_token, refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000, scope: data.scope };
}

function validRefresh(data: Record<string, unknown>): data is Record<string, unknown> & {
  access_token: string; refresh_token: string; expires_in: number; scope: string;
} {
  return typeof data.access_token === "string" && Boolean(data.access_token) && typeof data.refresh_token === "string"
    && Boolean(data.refresh_token) && typeof data.expires_in === "number" && data.expires_in > 0
    && typeof data.scope === "string" && data.scope.split(/\s+/).includes("chatgpt.tokens.use.direct");
}
