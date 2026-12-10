import { providerEndpoint, qwenBaseUrlForKey } from "../models/providers.js";
import type { ModelInfo } from "../models/catalog.js";
import { ENDPOINT_ENV, type EndpointKey } from "../models/endpoints.js";
import { isQwenChatModelId, pickPreferredQwenModel } from "../models/qwen-catalog.js";
import { detectProviderModels } from "../models/remote.js";
import { KEY_ENV, type KeyProvider } from "./model-keys.js";

export function envForKeyVerification(
  provider: KeyProvider,
  key: string,
  env: NodeJS.ProcessEnv,
  baseUrl?: string,
): NodeJS.ProcessEnv {
  if (!baseUrl?.trim()) return { ...env, [KEY_ENV[provider]]: key.trim() };
  const epKey: EndpointKey = provider === "qwen" && key.trim().startsWith("sk-sp-") ? "qwenTokenPlan" : provider;
  return { ...env, [KEY_ENV[provider]]: key.trim(), [ENDPOINT_ENV[epKey]]: baseUrl.trim() };
}

export type VerifyKeyResult =
  | { readonly ok: true; readonly resolvedModel?: string; readonly models?: readonly ModelInfo[]; readonly endpoint?: string }
  | { readonly ok: false; readonly reason: string };

/** Checks the provider, auto-detects available models, and selects a supported fallback model if needed. */
export async function verifyKey(
  provider: KeyProvider,
  key: string,
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
  model = "qwen3.8-flash",
): Promise<VerifyKeyResult> {
  try {
    if (provider === "qwen") return await verifyQwenKey(key, model, env, fetcher);
    const probeEnv = envForKeyVerification(provider, key, env);
    const detected = await detectProviderModels(provider, probeEnv, fetcher);
    if (!detected.ok) {
      return rejectedResponse(detected.status ?? 500, detected.reason);
    }
    const ids = detected.models.map((m) => m.id);
    const resolvedModel = ids.includes(model) ? model : (ids[0] ?? model);
    return { ok: true, resolvedModel, models: detected.models, endpoint: detected.endpoint };
  } catch {
    return { ok: false, reason: "provider unreachable (check the internet connection)" };
  }
}

async function verifyQwenKey(key: string, model: string, env: NodeJS.ProcessEnv, fetcher: typeof fetch): Promise<VerifyKeyResult> {
  const detected = await detectProviderModels("qwen", envForKeyVerification("qwen", key, env), fetcher);
  const detectedIds = detected.ok ? detected.models.map((m) => m.id) : [];
  const candidate = detectedIds.length > 0 ? (pickPreferredQwenModel(detectedIds, model) ?? model) : model;
  const response = await probeQwen(key, candidate, env, fetcher);
  if (response.ok) {
    const stream = await verifyQwenStream(response, candidate);
    if (!stream.ok) return stream;
    return detected.ok ? { ...stream, models: detected.models, endpoint: detected.endpoint } : stream;
  }
  await discardResponse(response);
  if (response.status === 400 || response.status === 404) {
    return verifyQwenFallbackModel(key, candidate, env, fetcher);
  }
  return rejectedResponse(response.status);
}

async function verifyQwenFallbackModel(key: string, requested: string, env: NodeJS.ProcessEnv, fetcher: typeof fetch): Promise<VerifyKeyResult> {
  const baseUrl = qwenBaseUrlForKey(key, env);
  const listRes = await fetcher(`${baseUrl}/models`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(10_000),
    redirect: "error",
  });
  if (!listRes.ok) {
    await discardResponse(listRes);
    return rejectedResponse(listRes.status);
  }
  const body = (await listRes.json().catch(() => ({}))) as { data?: Array<{ id?: unknown }> };
  const ids = (body.data ?? []).map(m => (typeof m?.id === "string" ? m.id : "")).filter(isQwenChatModelId);
  const fallback = pickPreferredQwenModel(ids.filter(id => id !== requested));
  if (!fallback) return { ok: false, reason: "provider answered 404 (selected model unavailable)" };
  const probeRes = await probeQwen(key, fallback, env, fetcher);
  if (probeRes.ok) {
    const stream = await verifyQwenStream(probeRes, fallback);
    if (!stream.ok) return stream;
    const detected = await detectProviderModels("qwen", envForKeyVerification("qwen", key, env), fetcher);
    return detected.ok ? { ...stream, models: detected.models, endpoint: baseUrl } : { ...stream, endpoint: baseUrl };
  }
  await discardResponse(probeRes);
  return rejectedResponse(probeRes.status);
}

function rejectedResponse(status: number, fallbackReason?: string): VerifyKeyResult {
  if (status === 401 || status === 403) return { ok: false, reason: "rejected" };
  return { ok: false, reason: fallbackReason || `provider answered ${status}` };
}

async function discardResponse(response: Response) {
  await response.body?.cancel().catch(() => undefined);
}

async function verifyQwenStream(response: Response, resolvedModel: string): Promise<VerifyKeyResult> {
  if (!response.body) return { ok: false, reason: "provider returned an empty response" };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (text.length < 65536) {
      const chunk = await reader.read();
      text += decoder.decode(chunk.value, { stream: !chunk.done });
      const lines = text.split(/\r?\n/);
      if (!chunk.done) lines.pop();
      const event = lines.find(line => line.startsWith("data:"));
      if (event) return parseQwenSseLine(event, resolvedModel);
      if (chunk.done) break;
    }
    return { ok: false, reason: "provider returned an empty response" };
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function parseQwenSseLine(event: string, resolvedModel: string): VerifyKeyResult {
  const data = JSON.parse(event.slice(5).trim()) as { error?: unknown; choices?: unknown };
  return data.error || !Array.isArray(data.choices)
    ? { ok: false, reason: "provider returned an invalid response" }
    : { ok: true, resolvedModel };
}

function probeQwen(key: string, model: string, env: NodeJS.ProcessEnv, fetcher: typeof fetch) {
  return fetcher(`${qwenBaseUrlForKey(key, env)}/chat/completions`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "Hi" }], max_tokens: 1, stream: true }),
  });
}

export function currentProviderEndpoint(provider: "anthropic" | "gemini" | "openai" | "qwen" | "ollama", key?: string, env: NodeJS.ProcessEnv = process.env): string {
  if (provider === "qwen") return qwenBaseUrlForKey(key, env);
  return providerEndpoint(provider, env);
}
