import type { SecretBox } from "./crypto.js";
import type { AuthStore } from "./store.js";

/**
 * Model API keys entered in the setup wizard: checked against the provider, stored encrypted in viper_pro.settings
 * and loaded into the process at start. A key already in the environment (.env, Docker, CI) always wins and is
 * never overwritten, so existing installs keep working unchanged.
 */
export const KEY_ENV = { anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY" } as const;
export type Provider = keyof typeof KEY_ENV;
export const isProvider = (value: unknown): value is Provider => typeof value === "string" && value in KEY_ENV;
const settingKey = (provider: Provider) => `model.key.${provider}`;
const fromDatabase = new Set<Provider>();

export async function loadStoredKeys(store: AuthStore, box: SecretBox, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  for (const provider of Object.keys(KEY_ENV) as Provider[]) {
    if (env[KEY_ENV[provider]]?.trim()) continue;
    const sealed = await store.setting(settingKey(provider));
    if (!sealed) continue;
    try { env[KEY_ENV[provider]] = box.open(sealed); fromDatabase.add(provider); }
    catch { console.error(JSON.stringify({ event: "viper_pro_model_key_unreadable", provider, hint: "VIPER_CURSOR_SECRET/VIPER_SECRET_KEY changed; enter the key again in settings" })); }
  }
}

export async function storeKey(store: AuthStore, box: SecretBox, provider: Provider, key: string, env: NodeJS.ProcessEnv = process.env) {
  await store.saveSetting(settingKey(provider), box.seal(key));
  env[KEY_ENV[provider]] = key; fromDatabase.add(provider);
}

/** Where each provider's key comes from, for the wizard and status (never the key itself). */
export function keyStatus(env: NodeJS.ProcessEnv = process.env) {
  return Object.fromEntries((Object.keys(KEY_ENV) as Provider[]).map(provider => [provider,
    env[KEY_ENV[provider]]?.trim() ? (fromDatabase.has(provider) ? "saved" : "environment") : "missing"]));
}

const ENDPOINTS: Record<Provider, (env: NodeJS.ProcessEnv) => { url: string; headers: (key: string) => Record<string, string> }> = {
  anthropic: () => ({ url: "https://api.anthropic.com/v1/models?limit=1", headers: key => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }) }),
  gemini: env => ({ url: `${(env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/openai/").replace(/\/?$/, "/")}models`,
    headers: key => ({ authorization: `Bearer ${key}` }) }),
  openai: env => ({ url: `${(env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "")}/models`, headers: key => ({ authorization: `Bearer ${key}` }) }),
};

/** Live check without spending tokens: list models with the key. ok=false carries a short reason for the user. */
export async function verifyKey(provider: Provider, key: string, env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch) {
  const endpoint = ENDPOINTS[provider](env);
  try {
    const response = await fetcher(endpoint.url, { headers: endpoint.headers(key), signal: AbortSignal.timeout(10_000) });
    if (response.ok) return { ok: true as const };
    return { ok: false as const, reason: response.status === 401 || response.status === 403 ? "rejected" : `provider answered ${response.status}` };
  } catch { return { ok: false as const, reason: "provider unreachable (check the internet connection)" }; }
}
