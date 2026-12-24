import { compatibleBaseUrl, providerEndpoint, type ModelEnvironment, type Provider } from "./providers.js";
import type { ModelInfo } from "./catalog.js";
import { enrichModelsWithMetadata } from "./endpoints.js";
import { formatQwenModelName, isQwenChatModelId, rankQwenModelId } from "./qwen-catalog.js";
import STANDARD_MODELS from "./standard-models.json" with { type: "json" };

interface OpenAiItem { readonly id?: unknown }
interface AnthropicItem {
  readonly id?: unknown; readonly display_name?: unknown; readonly max_input_tokens?: unknown; readonly lifecycle?: unknown;
}
interface GeminiNativeItem { readonly name?: unknown; readonly displayName?: unknown }

const EXCLUDED_OPENAI = /^(whisper|dall-e|tts|text-embedding|babbage|davinci|canary|moderation|sora|gpt-image)/i;
const EXCLUDED_GEMINI = /(embedding|aqa|imagen|veo|chirp|tts|image|nano-banana|live|native-audio|transcribe|robotics|computer-use|decision|omni|deep-research|lyria|genie|translate)/i;

export type DetectModelsResult =
  | { readonly ok: true; readonly models: readonly ModelInfo[]; readonly endpoint: string }
  | { readonly ok: false; readonly status?: number; readonly reason: string; readonly endpoint: string };

export async function fetchRemoteModels(
  provider: Provider,
  env: ModelEnvironment = process.env,
  fetcher: typeof fetch = fetch,
): Promise<readonly ModelInfo[] | null> {
  const res = await detectProviderModels(provider, env, fetcher);
  return res.ok ? res.models : null;
}

export async function detectProviderModels(
  provider: Provider,
  env: ModelEnvironment = process.env,
  fetcher: typeof fetch = fetch,
): Promise<DetectModelsResult> {
  if (provider === "anthropic") return detectAnthropicModels(env, fetcher);
  if (provider === "gemini") return detectGeminiModels(env, fetcher);
  if (provider === "openai") return detectOpenAiModels(env, fetcher);
  if (provider === "qwen") return detectQwenModels(env, fetcher);
  return { ok: false, reason: `Auto-detect tidak berlaku untuk ${provider}`, endpoint: "" };
}

function anthropicRootUrl(env: ModelEnvironment): string {
  return providerEndpoint("anthropic", env).replace(/\/v1\/?$/, "").replace(/\/+$/, "");
}

/**
 * With Claude Pro the key is the sentinel `claude-pro-active` and ANTHROPIC_BASE_URL points at the local bridge, which
 * answers /v1/models with the account's live list (token attached there). Skipping that case hid every new Claude model
 * (2026-12-23: 5.6 was usable but absent from the Web picker and Telegram /model).
 */
async function detectAnthropicModels(env: ModelEnvironment, fetcher: typeof fetch): Promise<DetectModelsResult> {
  const key = env.ANTHROPIC_API_KEY?.trim();
  const endpoint = anthropicRootUrl(env);
  const viaBridge = key === "claude-pro-active";
  if (!key || !usableAnthropicKey(key, endpoint)) {
    return { ok: false, reason: "ANTHROPIC_API_KEY belum diisi", endpoint };
  }
  try {
    const res = await fetcher(`${endpoint}/v1/models?limit=100`, {
      headers: { ...(viaBridge ? {} : { "x-api-key": key }), "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(10_000), redirect: "error",
    });
    if (!res.ok) return { ok: false, status: res.status, reason: `Anthropic answered ${res.status}`, endpoint };
    const body = (await res.json()) as { data?: readonly AnthropicItem[] };
    if (!Array.isArray(body?.data)) return { ok: false, reason: "Respons Anthropic tidak valid", endpoint };
    const models = enrichModelsWithMetadata(activeAnthropicModels(body.data), STANDARD_MODELS.anthropic);
    return models.length > 0
      ? { ok: true, models, endpoint }
      : { ok: false, reason: "Tidak ada model tersedia di akun Anthropic ini", endpoint };
  } catch {
    return { ok: false, reason: "Endpoint Anthropic tidak dapat dihubungi", endpoint };
  }
}

/** The Claude Pro sentinel is only meaningful to the local bridge; it must never be sent to a remote endpoint. */
function usableAnthropicKey(key: string, endpoint: string): boolean {
  return key !== "not-configured" && (key !== "claude-pro-active" || isLoopback(endpoint));
}

function activeAnthropicModels(items: readonly AnthropicItem[]) {
  return items
    .filter((m): m is AnthropicItem & { id: string } => typeof m?.id === "string" && m.id.length > 0
      && (m.lifecycle === undefined || m.lifecycle === "active"))
    .map(m => ({ id: m.id, name: typeof m.display_name === "string" ? m.display_name : m.id, description: "Model Anthropic Claude",
      ...(typeof m.max_input_tokens === "number" && m.max_input_tokens > 0 ? { contextWindow: m.max_input_tokens } : {}) }));
}

function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  } catch {
    return false;
  }
}

function geminiDetectionFailure(compat: DetectModelsResult, native: DetectModelsResult, endpoint: string): DetectModelsResult {
  const status = compat.ok ? (native.ok ? undefined : native.status) : compat.status;
  const reason = compat.ok ? (native.ok ? "Tidak ada model Gemini tersedia" : native.reason) : compat.reason;
  return { ok: false, ...(status !== undefined ? { status } : {}), reason, endpoint };
}

async function detectGeminiModels(env: ModelEnvironment, fetcher: typeof fetch): Promise<DetectModelsResult> {
  const key = env.GEMINI_API_KEY?.trim();
  const baseUrl = providerEndpoint("gemini", env);
  if (!key) return { ok: false, reason: "GEMINI_API_KEY belum diisi", endpoint: baseUrl };
  const compat = await fetchGeminiOpenAiCompat(baseUrl.replace(/\/?$/, "/"), key, fetcher);
  if (compat.ok && compat.models.length > 0) return { ...compat, endpoint: baseUrl };
  const native = await fetchGeminiNative(key, fetcher);
  if (native.ok && native.models.length > 0) return { ...native, endpoint: baseUrl };
  return geminiDetectionFailure(compat, native, baseUrl);
}

async function fetchGeminiOpenAiCompat(baseUrl: string, key: string, fetcher: typeof fetch): Promise<DetectModelsResult> {
  try {
    const res = await fetcher(`${baseUrl}models`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(8_000), redirect: "error",
    });
    if (!res.ok) return { ok: false, status: res.status, reason: `Gemini answered ${res.status}`, endpoint: baseUrl };
    const body = (await res.json()) as { data?: readonly OpenAiItem[] };
    if (!Array.isArray(body?.data)) return { ok: false, reason: "Respons Gemini tidak valid", endpoint: baseUrl };
    const raw = body.data
      .filter((m): m is { id: string } => typeof m?.id === "string" && m.id.toLowerCase().includes("gemini") && !EXCLUDED_GEMINI.test(m.id))
      .map(m => {
        const id = m.id.replace(/^models\//, "");
        return { id, name: id, description: "Model Google Gemini" };
      });
    return { ok: true, models: enrichModelsWithMetadata(raw, STANDARD_MODELS.gemini), endpoint: baseUrl };
  } catch {
    return { ok: false, reason: "Endpoint Gemini tidak dapat dihubungi", endpoint: baseUrl };
  }
}

async function fetchGeminiNative(key: string, fetcher: typeof fetch): Promise<DetectModelsResult> {
  const endpoint = "https://generativelanguage.googleapis.com/v1beta";
  try {
    const res = await fetcher(`${endpoint}/models?key=${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(8_000), redirect: "error",
    });
    if (!res.ok) return { ok: false, status: res.status, reason: `Gemini answered ${res.status}`, endpoint };
    const body = (await res.json()) as { models?: readonly GeminiNativeItem[] };
    if (!Array.isArray(body?.models)) return { ok: false, reason: "Respons Gemini tidak valid", endpoint };
    const raw = body.models
      .map(m => {
        const id = typeof m?.name === "string" ? m.name.replace(/^models\//, "") : "";
        const name = typeof m?.displayName === "string" ? m.displayName : id;
        return { id, name, description: "Model Google Gemini" };
      })
      .filter(m => m.id.toLowerCase().includes("gemini") && !EXCLUDED_GEMINI.test(m.id));
    return { ok: true, models: enrichModelsWithMetadata(raw, STANDARD_MODELS.gemini), endpoint };
  } catch {
    return { ok: false, reason: "Endpoint Gemini tidak dapat dihubungi", endpoint };
  }
}

async function detectOpenAiModels(env: ModelEnvironment, fetcher: typeof fetch): Promise<DetectModelsResult> {
  const key = env.OPENAI_API_KEY?.trim();
  const baseUrl = providerEndpoint("openai", env).replace(/\/+$/, "");
  if (!key) return { ok: false, reason: "OPENAI_API_KEY belum diisi", endpoint: baseUrl };
  try {
    const res = await fetcher(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(8_000), redirect: "error",
    });
    if (!res.ok) return { ok: false, status: res.status, reason: `OpenAI answered ${res.status}`, endpoint: baseUrl };
    const body = (await res.json()) as { data?: readonly OpenAiItem[] };
    if (!Array.isArray(body?.data)) return { ok: false, reason: "Respons OpenAI tidak valid", endpoint: baseUrl };
    const raw = body.data
      .filter((m): m is { id: string } => typeof m?.id === "string" && !EXCLUDED_OPENAI.test(m.id))
      .map(m => ({ id: m.id, name: m.id, description: "Model OpenAI" }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const models = enrichModelsWithMetadata(raw, STANDARD_MODELS.openai);
    return models.length > 0
      ? { ok: true, models, endpoint: baseUrl }
      : { ok: false, reason: "Tidak ada model chat tersedia di endpoint ini", endpoint: baseUrl };
  } catch {
    return { ok: false, reason: "Endpoint OpenAI tidak dapat dihubungi", endpoint: baseUrl };
  }
}

async function detectQwenModels(env: ModelEnvironment, fetcher: typeof fetch): Promise<DetectModelsResult> {
  const key = env.DASHSCOPE_API_KEY?.trim();
  if (!key) return { ok: false, reason: "DASHSCOPE_API_KEY belum diisi", endpoint: "" };
  const baseUrl = compatibleBaseUrl("qwen", env);
  try {
    const res = await fetcher(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(8_000), redirect: "error",
    });
    if (!res.ok) return { ok: false, status: res.status, reason: `DashScope answered ${res.status}`, endpoint: baseUrl };
    const body = (await res.json()) as { data?: readonly OpenAiItem[] };
    if (!Array.isArray(body?.data)) return { ok: false, reason: "Respons DashScope tidak valid", endpoint: baseUrl };
    const raw = body.data
      .map(m => (typeof m?.id === "string" ? m.id : ""))
      .filter(isQwenChatModelId)
      .sort((a, b) => rankQwenModelId(a) - rankQwenModelId(b) || a.localeCompare(b))
      .map(id => ({ id, name: formatQwenModelName(id), description: "Model Qwen · DashScope" }));
    const models = enrichModelsWithMetadata(raw, STANDARD_MODELS.qwen);
    return models.length > 0
      ? { ok: true, models, endpoint: baseUrl }
      : { ok: false, reason: "Tidak ada model chat tersedia di akun DashScope ini", endpoint: baseUrl };
  } catch {
    return { ok: false, reason: "Endpoint DashScope tidak dapat dihubungi", endpoint: baseUrl };
  }
}
