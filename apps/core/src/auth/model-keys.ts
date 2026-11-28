import type { SecretBox } from "./crypto.js";
import type { AuthStore } from "./store.js";
import { compatibleBaseUrl, type Provider } from "../models/providers.js";

/**
 * Model API keys entered in the setup wizard: checked against the provider, stored encrypted in viper_pro.settings
 * and loaded into the process at start. A key already in the environment (.env, Docker, CI) always wins and is
 * never overwritten, so existing installs keep working unchanged.
 */
export const KEY_ENV = { anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY", qwen: "DASHSCOPE_API_KEY", deepseek: "DEEPSEEK_API_KEY" } as const;
type KeyProvider = keyof typeof KEY_ENV;
const keyProviders = Object.keys(KEY_ENV) as KeyProvider[];
const settingKey = (provider: Provider) => `model.key.${provider}`;
const fromDatabase = new Set<Provider>();

export async function loadStoredKeys(store: AuthStore, box: SecretBox, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  for (const provider of keyProviders) {
    if (env[KEY_ENV[provider]]?.trim()) continue;
    const sealed = await store.setting(settingKey(provider));
    if (!sealed) continue;
    try { env[KEY_ENV[provider]] = box.open(sealed); fromDatabase.add(provider); }
    catch { console.error(JSON.stringify({ event: "viper_pro_model_key_unreadable", provider, hint: "VIPER_CURSOR_SECRET/VIPER_SECRET_KEY changed; enter the key again in settings" })); }
  }
}

export async function storeKey(store: AuthStore, box: SecretBox, provider: Provider, key: string, env: NodeJS.ProcessEnv = process.env) {
  if (provider === "ollama" || provider === "antigravity" || provider === "chatgpt") throw new Error("This provider does not use an API key");
  await store.saveSetting(settingKey(provider), box.seal(key));
  env[KEY_ENV[provider]] = key; fromDatabase.add(provider);
}

/** Where each provider's key comes from, for the wizard and status (never the key itself). */
export function keyStatus(env: NodeJS.ProcessEnv = process.env) {
  return Object.fromEntries([...keyProviders.map(provider => [provider,
    env[KEY_ENV[provider]]?.trim() ? (fromDatabase.has(provider) ? "saved" : "environment") : "missing"]), ["ollama", "not_required"]]);
}

const ENDPOINTS: Record<Exclude<KeyProvider, "qwen" | "deepseek">, (env: NodeJS.ProcessEnv) => { url: string; headers: (key: string) => Record<string, string> }> = {
  anthropic: () => ({ url: "https://api.anthropic.com/v1/models?limit=1", headers: key => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }) }),
  gemini: env => ({ url: `${(env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/openai/").replace(/\/?$/, "/")}models`,
    headers: key => ({ authorization: `Bearer ${key}` }) }),
  openai: env => ({ url: `${(env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "")}/models`, headers: key => ({ authorization: `Bearer ${key}` }) }),
};

/** Checks the provider. Qwen uses a one-token request to verify the selected model as well as the key. */
export async function verifyKey(provider: KeyProvider, key: string, env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch, model = "qwen3.8-flash") {
  try {
    if (provider === "deepseek") return await verifyDeepSeek(key, env, fetcher);
    const response = provider === "qwen" ? await probeQwen(key, model, env, fetcher) : await probeCatalog(provider, key, env, fetcher);
    if (response.ok && provider === "qwen") return await verifyQwenStream(response);
    await discardResponse(response);
    if (response.ok) return { ok: true as const };
    return rejectedResponse(response.status);
  } catch { return { ok: false as const, reason: "provider unreachable (check the internet connection)" }; }
}

function rejectedResponse(status: number) {
  return { ok: false as const, reason: status === 401 || status === 403 ? "rejected" : `provider answered ${status}` };
}

async function discardResponse(response: Response) {
  await response.body?.cancel().catch(() => undefined);
}

async function verifyQwenStream(response: Response) {
  if (!response.body) return { ok: false as const, reason: "provider returned an empty response" };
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
      if (event) {
        const data = JSON.parse(event.slice(5).trim()) as { error?: unknown; choices?: unknown };
        return data.error || !Array.isArray(data.choices)
          ? { ok: false as const, reason: "provider returned an invalid response" }
          : { ok: true as const };
      }
      if (chunk.done) break;
    }
    return { ok: false as const, reason: "provider returned an empty response" };
  } finally { await reader.cancel().catch(() => undefined); }
}

async function verifyDeepSeek(key: string, env: NodeJS.ProcessEnv, fetcher: typeof fetch) {
  const response = await fetcher(`${compatibleBaseUrl("deepseek", env)}/models`, {
    headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000), redirect: "error",
  });
  await discardResponse(response);
  return response.ok ? { ok: true as const } : rejectedResponse(response.status);
}

function probeCatalog(provider: Exclude<KeyProvider, "qwen" | "deepseek">, key: string, env: NodeJS.ProcessEnv, fetcher: typeof fetch) {
  const endpoint = ENDPOINTS[provider](env);
  return fetcher(endpoint.url, { headers: endpoint.headers(key), signal: AbortSignal.timeout(10_000), redirect: "error" });
}

function probeQwen(key: string, model: string, env: NodeJS.ProcessEnv, fetcher: typeof fetch) {
  return fetcher(`${compatibleBaseUrl("qwen", env)}/chat/completions`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "Hi" }], max_tokens: 1, stream: true }),
  });
}
