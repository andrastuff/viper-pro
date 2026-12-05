import type { TrustedScope } from "viper-engine";
import type { AntigravityTokenStore } from "./token-store.js";
import { rejectedRefresh } from "../oauth-refresh-error.js";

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

async function responseFailure(response: Response): Promise<never> {
  const detail = await googleErrorDetail(response);
  const retryAfter = response.headers.get("retry-after")?.trim();
  const retryNote = retryAfter && !/resets? in/i.test(detail) ? ` (Retry-After: ${retryAfter})` : "";
  throw new Error(`Antigravity request failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}${retryNote}`);
}

async function limitedJson(response: Response): Promise<ObjectValue> {
  if (!response.ok) return responseFailure(response);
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

export interface AntigravityModelQuota {
  readonly remainingFraction?: number;
  readonly resetAt?: number;
}

export interface AntigravityCatalogResult {
  readonly ids: readonly string[];
  readonly quotas: ReadonlyMap<string, AntigravityModelQuota>;
}

function clampedFraction(val: unknown): number | undefined {
  return typeof val === "number" && Number.isFinite(val) ? Math.max(0, Math.min(1, val)) : undefined;
}

function parsedTimestamp(val: unknown): number | undefined {
  const ts = typeof val === "string" ? Date.parse(val) : Number.NaN;
  return Number.isFinite(ts) ? ts : undefined;
}

function parseQuotaEntry(raw: unknown): AntigravityModelQuota | undefined {
  const qi = raw && typeof raw === "object" ? (raw as { quotaInfo?: { remainingFraction?: unknown; resetTime?: unknown } }).quotaInfo : undefined;
  if (!qi || typeof qi !== "object") return undefined;
  const remainingFraction = clampedFraction(qi.remainingFraction);
  const resetAt = parsedTimestamp(qi.resetTime);
  if (remainingFraction === undefined && resetAt === undefined) return undefined;
  return {
    ...(remainingFraction !== undefined ? { remainingFraction } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
  };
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
    const response = await this.fetcher(OAUTH_URL, { method: "POST", body, redirect: "error", signal: signalFor(signal) });
    if (response.status === 400) {
      if (await rejectedRefresh(response)) throw new Error("Antigravity account not connected: refresh rejected");
      throw new Error("Antigravity refresh failed (HTTP 400)");
    }
    const result = await limitedJson(response);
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

  async modelsWithQuota(scope: TrustedScope, signal?: AbortSignal): Promise<AntigravityCatalogResult> {
    const { token, project } = await this.context(scope, signal);
    const result = await this.post("fetchAvailableModels", token, { project }, signal);
    const models = asObject(result.models);
    const ids = Object.keys(models).filter(name => /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(name)).sort().slice(0, 200);
    const quotas = new Map<string, AntigravityModelQuota>();
    for (const id of ids) {
      const q = parseQuotaEntry(models[id]);
      if (q) quotas.set(id, q);
    }
    return { ids, quotas };
  }

  async models(scope: TrustedScope, signal?: AbortSignal): Promise<string[]> {
    return [...(await this.modelsWithQuota(scope, signal)).ids];
  }

  async generate(scope: TrustedScope, model: string, request: ObjectValue, requestId: string, signal?: AbortSignal) {
    const { token, project } = await this.context(scope, signal);
    return this.post("generateContent", token, { project, model, request, requestType: "agent", userAgent: "antigravity", requestId }, signal);
  }
}
