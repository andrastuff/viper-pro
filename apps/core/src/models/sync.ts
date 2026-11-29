import { loadModelsConfig, saveModelsConfig, type CustomModelItem } from "./config-store.js";
import STANDARD_MODELS from "./standard-models.json" with { type: "json" };
import { listOllamaModels } from "./ollama.js";
import { type Provider, PROVIDERS, compatibleBaseUrl, validModelId } from "./providers.js";

function pickTopGemini(rawModels: Array<{ name?: string }>): CustomModelItem[] {
  const ids = rawModels.map((m) => (m.name ?? "").replace(/^models\//, ""));
  const picks: CustomModelItem[] = [];

  const hydrogen = ids.find((id) => id.includes("hydrogen")) || "gemini-4-hydrogen";
  picks.push({ id: hydrogen, name: "Gemini 4 Hydrogen", description: "Model generasi Gemini 4 penalaran mutakhir" });

  const flash38 = ids.find((id) => id === "gemini-3.8-flash") || ids.find((id) => /gemini-3\.[78]-flash/.test(id)) || "gemini-3.8-flash";
  picks.push({ id: flash38, name: "Gemini 3.8 Flash", description: "Respon kilat, multimodal generasi 3.8" });

  const banana = ids.find((id) => id === "gemini-nano-banana-2.1") || ids.find((id) => id.includes("banana")) || "gemini-nano-banana-2.1";
  picks.push({ id: banana, name: "Gemini Nano Banana 2.1", description: "Model multimodal visual responsif" });

  const liteImg = ids.find((id) => id === "gemini-3.1-flash-lite-image") || ids.find((id) => /flash-lite.*image/.test(id)) || "gemini-3.1-flash-lite-image";
  picks.push({ id: liteImg, name: "Gemini 3.1 Flash-Lite Image", description: "Model multimodal visual hemat kuota" });

  return picks;
}

async function fetchGeminiModels(apiKey: string): Promise<CustomModelItem[]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Google Gemini API error: ${res.status} ${res.statusText}`);
  const data = (await res.json()) as { models?: Array<{ name?: string }> };
  return pickTopGemini(data.models ?? []);
}

function pickTopAnthropic(rawModels: Array<{ id: string }>): CustomModelItem[] {
  const ids = rawModels.map((m) => m.id);
  const picks: CustomModelItem[] = [];

  const opus = ids.find((id) => id === "claude-opus-5-5") || ids.find((id) => id.includes("opus-5")) || "claude-opus-5-5";
  picks.push({ id: opus, name: "Claude Opus 5.5", description: "Penalaran mendalam untuk masalah kompleks & arsitektur" });

  const sonnet = ids.find((id) => id === "claude-sonnet-5-5") || ids.find((id) => id.includes("sonnet-5")) || "claude-sonnet-5-5";
  picks.push({ id: sonnet, name: "Claude Sonnet 5.5", description: "Keseimbangan terbaik performa cerdas, coding, dan kecepatan" });

  const haiku = ids.find((id) => id === "claude-haiku-5-5") || ids.find((id) => id.includes("haiku-5")) || "claude-haiku-5-5";
  picks.push({ id: haiku, name: "Claude Haiku 5.5", description: "Kecepatan tinggi, hemat token, dan efisien" });

  const fable = ids.find((id) => id === "claude-fable-5-2") || ids.find((id) => id.includes("fable")) || "claude-fable-5-2";
  picks.push({ id: fable, name: "Claude Fable 5.2", description: "Model mutakhir untuk penulisan dan penalaran kreatif" });

  return picks;
}

async function fetchAnthropicModels(apiKey: string): Promise<CustomModelItem[]> {
  const url = "https://api.anthropic.com/v1/models?limit=100";
  const res = await fetch(url, { headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Anthropic Claude API error: ${res.status} ${res.statusText}`);
  const data = (await res.json()) as { data?: Array<{ id: string }> };
  return pickTopAnthropic(data.data ?? []);
}

function pickTopOpenAi(rawModels: Array<{ id: string }>): CustomModelItem[] {
  const ids = rawModels.map((m) => m.id);
  const picks: CustomModelItem[] = [];
  const o1Id = ids.find((id) => id === "o1") || "o1";
  picks.push({ id: o1Id, name: "o1", description: "Penalaran logika dan matematika mendalam" });

  const gpt4oId = ids.find((id) => id === "gpt-4o") || "gpt-4o";
  picks.push({ id: gpt4oId, name: "GPT-4o", description: "Model serbaguna untuk teks dan penalaran" });

  const gpt4oMiniId = ids.find((id) => id === "gpt-4o-mini") || "gpt-4o-mini";
  picks.push({ id: gpt4oMiniId, name: "GPT-4o Mini", description: "Cepat dan hemat biaya untuk tugas standar" });

  const o3MiniId = ids.find((id) => id === "o3-mini") || "o3-mini";
  picks.push({ id: o3MiniId, name: "o3-mini", description: "Penalaran STEM dan coding berkecepatan tinggi" });
  return picks;
}

async function fetchOpenAiModels(apiKey: string): Promise<CustomModelItem[]> {
  const url = `${(process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "")}/models`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`OpenAI API error: ${res.status} ${res.statusText}`);
  const data = (await res.json()) as { data?: Array<{ id: string }> };
  return pickTopOpenAi(data.data ?? []);
}

const STANDARD_QWEN: readonly CustomModelItem[] = STANDARD_MODELS.qwen;

async function fetchQwenModels(apiKey?: string): Promise<CustomModelItem[]> {
  // The curated list (same as standard-models.json): used when the live model list cannot be read.
  const fallback: CustomModelItem[] = STANDARD_QWEN.map(({ id, name, description, contextWindow }) =>
    ({ id, name, description, ...(contextWindow === undefined ? {} : { contextWindow }) }));
  if (!apiKey) return fallback;
  try {
    const url = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models";
    const res = await fetch(url, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { data?: Array<{ id: string }> };
    const ids = (data.data ?? []).map((m) => m.id);
    return fallback.filter((m) => ids.includes(m.id) || !ids.length);
  } catch {
    return fallback;
  }
}

async function fetchDeepSeekModels(apiKey: string): Promise<CustomModelItem[]> {
  const baseUrl = compatibleBaseUrl("deepseek", process.env);
  const res = await fetch(`${baseUrl}/models`, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(6000), redirect: "error" });
  if (!res.ok) throw new Error(`DeepSeek menjawab ${res.status}`);
  const body = (await res.json()) as { data?: readonly { id?: unknown }[] };
  return (body.data ?? [])
    .filter((m): m is { id: string } => typeof m?.id === "string" && validModelId(m.id))
    .map(m => ({ id: m.id, name: m.id, description: "Model DeepSeek" }));
}

async function fetchOllamaModels(): Promise<CustomModelItem[]> {
  const local = await listOllamaModels();
  return (local ?? []).slice(0, 4).map((id) => ({ id, name: id, badge: "Local", description: "Model lokal Ollama" }));
}

/** Providers whose model list needs an API key: the key's variable name (for the error message) and how to list models with it. */
const KEYED_SYNC: Readonly<Record<string, { readonly env: string; readonly fetch: (apiKey: string) => Promise<CustomModelItem[]> }>> = {
  gemini: { env: "GEMINI_API_KEY", fetch: fetchGeminiModels },
  anthropic: { env: "ANTHROPIC_API_KEY", fetch: fetchAnthropicModels },
  openai: { env: "OPENAI_API_KEY", fetch: fetchOpenAiModels },
  deepseek: { env: "DEEPSEEK_API_KEY", fetch: fetchDeepSeekModels },
};

async function fetchModelsForProvider(provider: Provider, apiKey?: string): Promise<CustomModelItem[]> {
  const keyed = Object.hasOwn(KEYED_SYNC, provider) ? KEYED_SYNC[provider] : undefined;
  if (keyed) {
    if (!apiKey) throw new Error(`${keyed.env} belum dikonfigurasi.`);
    return keyed.fetch(apiKey);
  }
  if (provider === "qwen") return fetchQwenModels(apiKey);
  if (provider === "ollama") return fetchOllamaModels();
  throw new Error(`Auto-sync tidak didukung untuk provider ${provider}`);
}

export async function syncProviderModels(provider: Provider, key?: string): Promise<{ ok: boolean; count: number; models: CustomModelItem[] }> {
  const envKey = PROVIDERS[provider].keyEnv;
  const apiKey = key?.trim() || (envKey ? process.env[envKey]?.trim() : undefined);
  const fetched = await fetchModelsForProvider(provider, apiKey);

  const currentConfig = loadModelsConfig();
  const existing = currentConfig.providers?.[provider] ?? [];
  const existingIds = new Set(existing.map((m) => m.id));

  const combined = [...existing];
  for (const item of fetched) {
    if (!existingIds.has(item.id)) {
      combined.push(item);
      existingIds.add(item.id);
    }
  }

  const finalModels = combined.length > 0 ? combined : fetched;

  await saveModelsConfig({
    ...currentConfig,
    providers: { ...currentConfig.providers, [provider]: finalModels },
  });
  return { ok: true, count: finalModels.length, models: finalModels };
}
