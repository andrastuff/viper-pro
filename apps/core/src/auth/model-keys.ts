import type { SecretBox } from "./crypto.js";
import type { AuthStore } from "./store.js";
import { type Provider } from "../models/providers.js";

export { currentProviderEndpoint, envForKeyVerification, verifyKey, type VerifyKeyResult } from "./verify-key.js";

/**
 * Model API keys managed across server .env and encrypted database storage (viper_pro.settings).
 * Both the initial .env key and any saved database key remain selectable via model.key_source.<provider>.
 */
export const KEY_ENV = { anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY", qwen: "DASHSCOPE_API_KEY" } as const;
export type KeyProvider = keyof typeof KEY_ENV;
export type KeySource = "environment" | "saved";
export type KeyStateValue = "environment" | "saved" | "missing" | "not_required";
export interface KeySourceInfo {
  readonly active: KeyStateValue;
  readonly hasEnv: boolean;
  readonly hasSaved: boolean;
}

const keyProviders = Object.keys(KEY_ENV) as KeyProvider[];
const settingKey = (provider: Provider) => `model.key.${provider}`;
const sourceSettingKey = (provider: Provider) => `model.key_source.${provider}`;
const SENTINEL_KEYS = new Set(["claude-pro-active", "not-configured"]);
const displacedEnvByObj = new WeakMap<object, Map<KeyProvider, string>>();
const activeSavedByObj = new WeakMap<object, Map<KeyProvider, string>>();

function realKeyOrUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return !trimmed || SENTINEL_KEYS.has(trimmed) ? undefined : trimmed;
}

function mapFor<V>(wm: WeakMap<object, Map<KeyProvider, V>>, env: object): Map<KeyProvider, V> {
  let map = wm.get(env);
  if (!map) {
    map = new Map<KeyProvider, V>();
    wm.set(env, map);
  }
  return map;
}

function isKeyProvider(provider: Provider): provider is KeyProvider {
  return Object.hasOwn(KEY_ENV, provider);
}

function captureEnvValue(provider: KeyProvider, env: NodeJS.ProcessEnv): void {
  const current = realKeyOrUndefined(env[KEY_ENV[provider]]);
  const savedActive = mapFor(activeSavedByObj, env).get(provider);
  if (current && current !== savedActive) {
    mapFor(displacedEnvByObj, env).set(provider, current);
  }
}

function resolveEnvValue(provider: KeyProvider, env: NodeJS.ProcessEnv): string | undefined {
  const current = realKeyOrUndefined(env[KEY_ENV[provider]]);
  const savedActive = mapFor(activeSavedByObj, env).get(provider);
  if (current && current !== savedActive) return current;
  return mapFor(displacedEnvByObj, env).get(provider);
}

async function openSavedKey(store: AuthStore, box: SecretBox, provider: KeyProvider, logUnreadable = false): Promise<string | undefined> {
  const sealed = await store.setting(settingKey(provider));
  if (!sealed) return undefined;
  try {
    return box.open(sealed);
  } catch {
    if (logUnreadable) {
      console.error(JSON.stringify({
        event: "viper_pro_model_key_unreadable",
        provider,
        hint: "VIPER_CURSOR_SECRET/VIPER_SECRET_KEY changed; enter the key again in settings",
      }));
    }
    return undefined;
  }
}

function applyBootKey(
  provider: KeyProvider,
  rawEnv: string | undefined,
  saved: string | undefined,
  preferred: string | undefined,
  env: NodeJS.ProcessEnv,
): void {
  const savedMap = mapFor(activeSavedByObj, env);
  if (saved && (preferred === "saved" || !rawEnv)) {
    if (rawEnv) mapFor(displacedEnvByObj, env).set(provider, rawEnv);
    env[KEY_ENV[provider]] = saved;
    savedMap.set(provider, saved);
    return;
  }
  if (rawEnv) savedMap.delete(provider);
}

export async function loadStoredKeys(store: AuthStore, box: SecretBox, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  for (const provider of keyProviders) {
    captureEnvValue(provider, env);
    const rawEnv = resolveEnvValue(provider, env);
    const saved = await openSavedKey(store, box, provider, true);
    const preferred = await store.setting(sourceSettingKey(provider)) ?? undefined;
    applyBootKey(provider, rawEnv, saved, preferred, env);
  }
}

export async function storeKey(store: AuthStore, box: SecretBox, provider: Provider, key: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (!isKeyProvider(provider)) throw new Error("This provider does not use an API key");
  const trimmed = key.trim();
  captureEnvValue(provider, env);
  await store.saveSetting(settingKey(provider), box.seal(trimmed));
  await store.saveSetting(sourceSettingKey(provider), "saved");
  env[KEY_ENV[provider]] = trimmed;
  mapFor(activeSavedByObj, env).set(provider, trimmed);
}

export async function selectKeySource(
  store: AuthStore,
  box: SecretBox,
  provider: Provider,
  source: KeySource,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  if (!isKeyProvider(provider)) return { ok: false, message: "This provider does not use an API key." };
  captureEnvValue(provider, env);
  if (source === "environment") return activateEnvKey(store, provider, env);
  return activateSavedKey(store, box, provider, env);
}

async function activateEnvKey(store: AuthStore, provider: KeyProvider, env: NodeJS.ProcessEnv) {
  const envVal = resolveEnvValue(provider, env);
  if (!envVal) return { ok: false as const, message: `${KEY_ENV[provider]} is not configured in the server .env.` };
  await store.saveSetting(sourceSettingKey(provider), "environment");
  env[KEY_ENV[provider]] = envVal;
  mapFor(activeSavedByObj, env).delete(provider);
  return { ok: true as const };
}

async function activateSavedKey(store: AuthStore, box: SecretBox, provider: KeyProvider, env: NodeJS.ProcessEnv) {
  const saved = await openSavedKey(store, box, provider);
  if (!saved) return { ok: false as const, message: `No saved API key for ${provider}. Enter an API key first.` };
  await store.saveSetting(sourceSettingKey(provider), "saved");
  env[KEY_ENV[provider]] = saved;
  mapFor(activeSavedByObj, env).set(provider, saved);
  return { ok: true as const };
}

/** Where each provider's key comes from, for the wizard and status (never the key itself). */
export function keyStatus(env: NodeJS.ProcessEnv = process.env): Record<string, KeyStateValue> {
  const savedMap = mapFor(activeSavedByObj, env);
  return Object.fromEntries([
    ...keyProviders.map((provider) => {
      const val = realKeyOrUndefined(env[KEY_ENV[provider]]);
      const state: KeyStateValue = !val ? "missing" : (savedMap.get(provider) === val ? "saved" : "environment");
      return [provider, state];
    }),
    ["ollama", "not_required"],
  ]);
}

export async function keySources(store: AuthStore, box: SecretBox, env: NodeJS.ProcessEnv = process.env): Promise<Record<string, KeySourceInfo>> {
  const activeStates = keyStatus(env);
  const entries: Array<[string, KeySourceInfo]> = [];
  for (const provider of keyProviders) {
    captureEnvValue(provider, env);
    const hasEnv = Boolean(resolveEnvValue(provider, env));
    const hasSaved = Boolean(await openSavedKey(store, box, provider));
    entries.push([provider, { active: activeStates[provider] ?? "missing", hasEnv, hasSaved }]);
  }
  entries.push(["ollama", { active: "not_required", hasEnv: false, hasSaved: false }]);
  return Object.fromEntries(entries);
}

export function activeKeyValueForSource(provider: KeyProvider, source: KeySource, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return source === "environment" ? resolveEnvValue(provider, env) : (realKeyOrUndefined(env[KEY_ENV[provider]]));
}

export async function storedKeyValue(store: AuthStore, box: SecretBox, provider: KeyProvider): Promise<string | undefined> {
  return openSavedKey(store, box, provider);
}
