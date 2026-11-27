import type { TrustedScope } from "viper-engine";
import type { AntigravityTokenStore } from "./token-store.js";

const OAUTH_URL = "https://oauth2.googleapis.com/token";
const API_ROOT = "https://daily-cloudcode-pa.googleapis.com/v1internal:";
const MAX_BYTES = 16 * 1024 * 1024;
type ObjectValue = Record<string, unknown>;
type Fetcher = typeof fetch;

function asObject(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Antigravity response");
  return value as ObjectValue;
}

/** Only Google's structured `error.status`/`error.message` are surfaced; any other body stays hidden. */
async function googleErrorDetail(response: Response): Promise<string> {
  try {
    const raw = (await response.text()).slice(0, 8192);
    const error = (JSON.parse(raw) as { error?: { status?: unknown; message?: unknown } }).error;
    const parts = [error?.status, error?.message].filter((v): v is string => typeof v === "string" && v.length > 0);
    return parts.join(" - ").replace(/\s+/g, " ").replace(/[^\x20-\x7E]/g, "").slice(0, 300);
  } catch { return ""; }
}

async function limitedJson(response: Response): Promise<ObjectValue> {
  if (!response.ok) {
    const detail = await googleErrorDetail(response);
    throw new Error(`Antigravity request failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}`);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty Antigravity response");
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const result = await reader.read(); if (result.done) break;
      size += result.value.byteLength; if (size > MAX_BYTES) throw new Error("Antigravity response too large");
      chunks.push(result.value);
    }
    return asObject(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } finally { await reader.cancel().catch(() => undefined); }
}

function signalFor(signal?: AbortSignal, timeout = 30000) {
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
}

export interface AntigravityClientOptions {
  readonly tokens: Pick<AntigravityTokenStore, "load">;
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly resolveClient?: () => Promise<{ readonly clientId: string; readonly clientSecret: string }>;
  readonly fetcher?: Fetcher;
}

/** Requests are scoped per user; access tokens stay in memory and are never returned in errors. */
export class AntigravityClient {
  private readonly fetcher: Fetcher;
  constructor(private readonly options: AntigravityClientOptions) { this.fetcher = options.fetcher ?? fetch; }

  private async accessToken(scope: TrustedScope, signal?: AbortSignal): Promise<string> {
    const refreshToken = await this.options.tokens.load(scope);
    if (!refreshToken) throw new Error("Antigravity account not connected");
    const oauth = this.options.resolveClient ? await this.options.resolveClient() : this.options;
    if (!oauth.clientId || !oauth.clientSecret) throw new Error("Antigravity OAuth client unavailable");
    const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken,
      client_id: oauth.clientId, client_secret: oauth.clientSecret });
    const result = await limitedJson(await this.fetcher(OAUTH_URL, { method: "POST", body, redirect: "error", signal: signalFor(signal) }));
    if (typeof result.access_token !== "string" || !result.access_token) throw new Error("Antigravity authentication failed");
    return result.access_token;
  }

  private async post(method: "loadCodeAssist" | "generateContent" | "fetchAvailableModels", token: string, data: ObjectValue, signal?: AbortSignal) {
    const body = JSON.stringify(data);
    if (Buffer.byteLength(body) > MAX_BYTES) throw new Error("Antigravity request too large");
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json", "user-agent": "antigravity/1.0",
      "client-metadata": JSON.stringify({ ideType: "ANTIGRAVITY", platform: "WINDOWS", pluginType: "GEMINI" }) };
    const timeout = method === "generateContent" ? 180000 : 30000;
    return limitedJson(await this.fetcher(`${API_ROOT}${method}`, { method: "POST", headers, body, redirect: "error", signal: signalFor(signal, timeout) }));
  }

  private async context(scope: TrustedScope, signal?: AbortSignal) {
    const token = await this.accessToken(scope, signal);
    const projectResult = await this.post("loadCodeAssist", token, {}, signal);
    const project = projectResult.cloudaicompanionProject;
    if (typeof project !== "string" || !project) throw new Error("Antigravity project unavailable");
    return { token, project };
  }

  async models(scope: TrustedScope, signal?: AbortSignal): Promise<string[]> {
    const { token, project } = await this.context(scope, signal);
    const result = await this.post("fetchAvailableModels", token, { project }, signal);
    const models = asObject(result.models);
    return Object.keys(models).filter(name => /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(name)).sort().slice(0, 200);
  }

  async generate(scope: TrustedScope, model: string, request: ObjectValue, requestId: string, signal?: AbortSignal) {
    const { token, project } = await this.context(scope, signal);
    return this.post("generateContent", token, { project, model, request, requestType: "agent", userAgent: "antigravity", requestId }, signal);
  }
}
