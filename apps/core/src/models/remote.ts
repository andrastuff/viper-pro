import { compatibleBaseUrl, validModelId, type ModelEnvironment, type Provider } from "./providers.js";
import type { ModelInfo } from "./catalog.js";

interface OpenAiItem { readonly id?: unknown }
interface AnthropicItem { readonly id?: unknown; readonly display_name?: unknown }
interface GeminiNativeItem { readonly name?: unknown; readonly displayName?: unknown }

export async function fetchRemoteModels(
  provider: Provider,
  env: ModelEnvironment = process.env,
  fetcher: typeof fetch = fetch,
): Promise<readonly ModelInfo[] | null> {
  if (provider === "anthropic") return fetchAnthropicModels(env, fetcher);
  if (provider === "gemini") return fetchGeminiModels(env, fetcher);
  if (provider === "openai") return fetchOpenAiModels(env, fetcher);
  if (provider === "qwen") return fetchQwenModels(env, fetcher);
  if (provider === "deepseek") return fetchDeepSeekModels(env, fetcher);
  return null;
}

async function fetchAnthropicModels(env: ModelEnvironment, fetcher: typeof fetch): Promise<readonly ModelInfo[] | null> {
  const key = env.ANTHROPIC_API_KEY?.trim();
  if (!key || key === "claude-pro-active" || key === "not-configured") return null;
  try {
    const res = await fetcher("https://api.anthropic.com/v1/models?limit=100", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(4000), redirect: "error",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: readonly AnthropicItem[] };
    if (!Array.isArray(body?.data)) return null;
    const models = body.data
      .filter((m): m is { id: string; display_name?: string } => typeof m?.id === "string" && validModelId(m.id))
      .map(m => ({ id: m.id, name: typeof m.display_name === "string" ? m.display_name : m.id, description: "Model Anthropic Claude" }));
    return models.length > 0 ? models : null;
  } catch { return null; }
}

async function fetchGeminiModels(env: ModelEnvironment, fetcher: typeof fetch): Promise<readonly ModelInfo[] | null> {
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  const list = await fetchGeminiOpenAiCompat(env, key, fetcher);
  if (list && list.length > 0) return list;
  return fetchGeminiNative(key, fetcher);
}

async function fetchGeminiOpenAiCompat(env: ModelEnvironment, key: string, fetcher: typeof fetch): Promise<readonly ModelInfo[] | null> {
  try {
    const baseUrl = (env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/openai/").replace(/\/?$/, "/");
    const res = await fetcher(`${baseUrl}models`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(4000), redirect: "error",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: readonly OpenAiItem[] };
    if (!Array.isArray(body?.data)) return null;
    const items = body.data
      .filter((m): m is { id: string } => typeof m?.id === "string" && validModelId(m.id) && m.id.toLowerCase().includes("gemini"))
      .map(m => ({ id: m.id, name: m.id, description: "Model Google Gemini" }));
    return items.length > 0 ? items : null;
  } catch { return null; }
}

async function fetchGeminiNative(key: string, fetcher: typeof fetch): Promise<readonly ModelInfo[] | null> {
  try {
    const res = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`, {
      signal: AbortSignal.timeout(4000), redirect: "error",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { models?: readonly GeminiNativeItem[] };
    if (!Array.isArray(body?.models)) return null;
    const items = body.models
      .map(m => {
        const id = typeof m?.name === "string" ? m.name.replace(/^models\//, "") : "";
        const name = typeof m?.displayName === "string" ? m.displayName : id;
        return { id, name, description: "Model Google Gemini" };
      })
      .filter(m => validModelId(m.id) && m.id.toLowerCase().includes("gemini"));
    return items.length > 0 ? items : null;
  } catch { return null; }
}

async function fetchOpenAiModels(env: ModelEnvironment, fetcher: typeof fetch): Promise<readonly ModelInfo[] | null> {
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) return null;
  try {
    const baseUrl = (env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "");
    const res = await fetcher(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(4000), redirect: "error",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: readonly OpenAiItem[] };
    if (!Array.isArray(body?.data)) return null;
    const excluded = /^(whisper|dall-e|tts|text-embedding|babbage|davinci|canary)/i;
    const items = body.data
      .filter((m): m is { id: string } => typeof m?.id === "string" && validModelId(m.id) && !excluded.test(m.id))
      .map(m => ({ id: m.id, name: m.id, description: "Model OpenAI" }))
      .sort((a, b) => a.id.localeCompare(b.id));
    return items.length > 0 ? items : null;
  } catch { return null; }
}

async function fetchDeepSeekModels(env: ModelEnvironment, fetcher: typeof fetch): Promise<readonly ModelInfo[] | null> {
  const key = env.DEEPSEEK_API_KEY?.trim();
  if (!key) return null;
  try {
    const baseUrl = compatibleBaseUrl("deepseek", env);
    const res = await fetcher(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(4000), redirect: "error",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: readonly OpenAiItem[] };
    if (!Array.isArray(body?.data)) return null;
    const items = body.data
      .filter((m): m is { id: string } => typeof m?.id === "string" && validModelId(m.id))
      .map(m => ({ id: m.id, name: m.id, description: "Model DeepSeek" }))
      .sort((a, b) => a.id.localeCompare(b.id));
    return items.length > 0 ? items : null;
  } catch { return null; }
}

async function fetchQwenModels(env: ModelEnvironment, fetcher: typeof fetch): Promise<readonly ModelInfo[] | null> {
  const key = env.DASHSCOPE_API_KEY?.trim();
  if (!key) return null;
  try {
    const baseUrl = compatibleBaseUrl("qwen", env);
    const res = await fetcher(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(4000), redirect: "error",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: readonly OpenAiItem[] };
    if (!Array.isArray(body?.data)) return null;
    const items = body.data
      .filter((m): m is { id: string } => typeof m?.id === "string" && validModelId(m.id))
      .map(m => ({ id: m.id, name: m.id, description: "Model Qwen · DashScope" }))
      .sort((a, b) => a.id.localeCompare(b.id));
    return items.length > 0 ? items : null;
  } catch { return null; }
}
