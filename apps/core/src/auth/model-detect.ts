import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { z } from "zod";
import { getClaudeBridge } from "../integrations/claude/routes.js";
import type { ModelInfo } from "../models/catalog.js";
import { curateAntigravityModels } from "../models/antigravity/catalog.js";
import { loadModelsConfig } from "../models/config-store.js";
import { persistProviderEndpoint } from "../models/dynamic.js";
import {
  isAllowedEndpointUrl,
  resolveAllEndpoints,
  validateEndpointUrl,
  type EndpointKey,
} from "../models/endpoints.js";
import { listOllamaModels } from "../models/ollama.js";
import { isProvider, PROVIDERS, type Provider } from "../models/providers.js";
import { pickPreferredQwenModel } from "../models/qwen-catalog.js";
import { detectProviderModels } from "../models/remote.js";
import type { AuthRouteDeps } from "./http.js";
import {
  KEY_ENV,
  activeKeyValueForSource,
  currentProviderEndpoint,
  envForKeyVerification,
  storedKeyValue,
  type KeyProvider,
  type KeySource,
} from "./model-keys.js";
import type { Account } from "./store.js";

export const detectInput = z.object({
  provider: z.string().max(40),
  apiKey: z.string().trim().min(8).max(500).optional(),
  keySource: z.enum(["environment", "saved"]).optional(),
  baseUrl: z.string().trim().max(300).optional(),
}).strict();

export type DetectRequest = z.infer<typeof detectInput>;

function isKeyProv(p: Provider): p is KeyProvider {
  return p === "anthropic" || p === "gemini" || p === "openai" || p === "qwen";
}

async function resolveKeyForDetection(
  provider: KeyProvider,
  data: DetectRequest,
  deps: Pick<AuthRouteDeps, "store" | "box">,
): Promise<string | undefined> {
  if (data.apiKey?.trim()) return data.apiKey.trim();
  if (data.keySource === "saved") return storedKeyValue(deps.store, deps.box, provider);
  if (data.keySource === "environment") return activeKeyValueForSource(provider, "environment", process.env);
  return activeKeyValueForSource(provider, "saved", process.env)
    ?? activeKeyValueForSource(provider, "environment", process.env);
}

export async function detectModelsForRequest(data: DetectRequest, account: Account, deps: AuthRouteDeps) {
  const provider = data.provider.trim().toLowerCase();
  if (!isProvider(provider)) return { ok: false as const, code: "INVALID_PROVIDER", message: "Provider tidak didukung." };
  if (data.baseUrl?.trim() && !isAllowedEndpointUrl(data.baseUrl.trim())) {
    return { ok: false as const, code: "INVALID_ENDPOINT", message: "Endpoint harus berupa HTTPS atau HTTP loopback yang valid." };
  }
  if (provider === "ollama") return detectOllama(data.baseUrl);
  if (provider === "antigravity" || provider === "chatgpt") return detectOAuthModels(provider, account, deps);
  return detectApiProviderModels(provider, data, deps);
}

async function detectOllama(baseUrl?: string) {
  const endpoint = baseUrl?.trim() || currentProviderEndpoint("ollama");
  const ids = await listOllamaModels({ ...process.env, OLLAMA_BASE_URL: endpoint });
  if (ids === null) return { ok: false as const, code: "PROVIDER_UNREACHABLE", message: "Server Ollama belum terhubung." };
  const models: readonly ModelInfo[] = ids.map((id) => ({ id, name: id, description: "Model Ollama lokal" }));
  return { ok: true as const, models, resolvedModel: models[0]?.id, endpoint };
}

async function detectOAuthModels(provider: "antigravity" | "chatgpt", account: Account, deps: AuthRouteDeps) {
  const models = await scopedOAuthModels(provider, account, deps);
  if (!models.length) {
    return { ok: false as const, code: "OAUTH_NOT_CONNECTED", message: `Hubungkan akun OAuth ${provider} terlebih dahulu.` };
  }
  return { ok: true as const, models, resolvedModel: models[0]?.id, endpoint: "" };
}

async function detectApiProviderModels(provider: KeyProvider, data: DetectRequest, deps: AuthRouteDeps) {
  const key = await resolveKeyForDetection(provider, data, deps);
  if (!key) {
    return { ok: false as const, code: "MODEL_KEY_REQUIRED", message: `Masukkan ${KEY_ENV[provider]} terlebih dahulu.` };
  }
  const probeEnv = envForKeyVerification(provider, key, process.env, data.baseUrl);
  const res = await detectProviderModels(provider, probeEnv);
  if (!res.ok) {
    const code = res.status === 401 || res.status === 403 ? "MODEL_KEY_REJECTED" : "DETECTION_FAILED";
    return { ok: false as const, code, message: res.reason };
  }
  const ids = res.models.map((m) => m.id);
  const resolvedModel = provider === "qwen" ? (pickPreferredQwenModel(ids) ?? ids[0]) : ids[0];
  return { ok: true as const, models: res.models, resolvedModel, endpoint: res.endpoint };
}

export async function scopedOAuthModels(provider: "antigravity" | "chatgpt", account: Account, deps: AuthRouteDeps): Promise<readonly ModelInfo[]> {
  if (provider === "antigravity" && deps.antigravity) {
    const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", account.actorId), appId: parseId("app", deps.antigravity.appId) });
    if (!(await deps.antigravity.tokens.load(scope))) return [];
    const ids = await deps.antigravity.client.models(scope).catch(() => []);
    return curateAntigravityModels(ids);
  }
  if (provider === "chatgpt" && deps.chatgpt) {
    const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", account.actorId), appId: parseId("app", deps.chatgpt.appId) });
    const list = await deps.chatgpt.service.models(scope).catch(() => []);
    return list.map((m) => ({ ...m, description: "Menggunakan paket ChatGPT Anda" }));
  }
  return [];
}

function resolveEndpointTargetKey(provider: Exclude<Provider, "antigravity" | "chatgpt">, apiKey?: string): EndpointKey {
  const keyEnv = PROVIDERS[provider].keyEnv;
  const effectiveKey = apiKey?.trim() || (keyEnv ? process.env[keyEnv] : undefined);
  return provider === "qwen" && effectiveKey?.trim().startsWith("sk-sp-") ? "qwenTokenPlan" : provider;
}

export async function saveEndpointIfProvided(provider: Provider, apiKey: string | undefined, baseUrl: string | undefined): Promise<void> {
  const trimmed = baseUrl?.trim();
  if (!trimmed || provider === "antigravity" || provider === "chatgpt") return;
  const normalized = validateEndpointUrl(trimmed);
  await persistProviderEndpoint(resolveEndpointTargetKey(provider, apiKey), normalized);
}

export async function syncClaudeBridgeForSource(
  provider: Provider,
  keySource: KeySource | undefined,
  hasNewKey: boolean,
  deps: AuthRouteDeps,
): Promise<void> {
  if (provider !== "anthropic" || !deps.workspaceRoot || (!hasNewKey && !keySource)) return;
  const { manager, bridge } = getClaudeBridge(deps.workspaceRoot);
  if (manager.getCredentials()?.accessToken) {
    await manager.setAuthMode("api_key");
  }
  await bridge.stop();
}

export async function readOAuthSummary(account: Account, deps: AuthRouteDeps) {
  const agy = await scopedOAuthModels("antigravity", account, deps);
  const gpt = await scopedOAuthModels("chatgpt", account, deps);
  let claudeConnected = false;
  let claudeActive = false;
  if (deps.workspaceRoot) {
    const { manager, bridge } = getClaudeBridge(deps.workspaceRoot);
    const creds = manager.getCredentials();
    claudeConnected = Boolean(creds?.accessToken);
    claudeActive = Boolean(claudeConnected && creds?.authMode !== "api_key" && bridge.isRunning);
  }
  return {
    anthropic: { connected: claudeConnected, active: claudeActive },
    gemini: { connected: agy.length > 0, models: agy },
    openai: { connected: gpt.length > 0, models: gpt },
  };
}

export function readConfiguredEndpoints() {
  const effectiveEnv: Record<string, string | undefined> = { ...process.env };
  if (effectiveEnv.ANTHROPIC_API_KEY === "claude-pro-active") delete effectiveEnv.ANTHROPIC_BASE_URL;
  return resolveAllEndpoints(effectiveEnv, loadModelsConfig().endpoints);
}

export async function verifySpecialProviderOnboarding(provider: "antigravity" | "chatgpt", account: Account, deps: AuthRouteDeps) {
  const models = await scopedOAuthModels(provider, account, deps);
  if (!models.length) {
    const label = provider === "chatgpt" ? "ChatGPT" : "Antigravity";
    return { error: `${provider.toUpperCase()}_SETUP_REQUIRED`, message: `Hubungkan akun OAuth ${label} terlebih dahulu.` };
  }
  return { provider };
}

export async function enrichCatalogForAccount(catalog: import("../models/catalog.js").ModelCatalog, account: Account, deps: AuthRouteDeps) {
  const oauth = await readOAuthSummary(account, deps);
  const providers = catalog.providers.map((provider) => {
    if (provider.id === "antigravity" && oauth.gemini.connected) {
      const { disabledReason: _r, ...rest } = provider;
      return { ...rest, enabled: true, models: oauth.gemini.models };
    }
    if (provider.id === "chatgpt" && oauth.openai.connected) {
      const { disabledReason: _r, ...rest } = provider;
      return { ...rest, enabled: true, models: oauth.openai.models };
    }
    if (provider.id === "anthropic" && oauth.anthropic.active) {
      const { disabledReason: _r, ...rest } = provider;
      return { ...rest, enabled: true };
    }
    return provider;
  });
  return { catalog: { ...catalog, providers }, oauth };
}
