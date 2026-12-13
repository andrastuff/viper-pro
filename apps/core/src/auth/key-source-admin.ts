import type { SecretBox } from "./crypto.js";
import type { AuthStore } from "./store.js";
import { activeKeyValueForSource, keySources, selectKeySource, storedKeyValue, KEY_ENV, type KeyProvider, type KeySource } from "./model-keys.js";
import { syncClaudeBridgeForSource } from "./model-detect.js";
import { syncProviderModels } from "../models/sync.js";
import type { DynamicModelManager } from "../models/dynamic.js";
import type { Provider } from "../models/providers.js";

/** One provider's key options for chat channels: which source is active, which exist, and a last-4 hint per source (never the key). */
export interface KeySourceChoice {
  readonly active: "environment" | "saved" | "missing" | "not_required";
  readonly hasEnv: boolean;
  readonly hasSaved: boolean;
  readonly envHint?: string;
  readonly savedHint?: string;
}

export interface KeySourceAdmin {
  list(): Promise<Record<string, KeySourceChoice>>;
  select(provider: string, source: KeySource): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
}

const hint = (value: string | undefined) => value && value.length >= 12 ? `…${value.slice(-4)}` : undefined;
const isKeyProvider = (provider: string): provider is KeyProvider => Object.hasOwn(KEY_ENV, provider);

/**
 * Same switch as Settings → Model (model.key_source.<provider>), for Telegram: server-wide, so the HTTP route lets only a
 * model manager (owner/verified operator) use it. Switching rebinds the active model and refreshes that provider's list.
 */
export function keySourceAdmin(store: AuthStore, box: SecretBox, models: Pick<DynamicModelManager, "rebindCurrent" | "refreshCatalog">,
  workspaceRoot?: string, env: NodeJS.ProcessEnv = process.env): KeySourceAdmin {
  return {
    async list() {
      const sources = await keySources(store, box, env);
      const out: Record<string, KeySourceChoice> = {};
      for (const [provider, info] of Object.entries(sources)) {
        if (!isKeyProvider(provider)) { out[provider] = info; continue; }
        const envHint = info.hasEnv ? hint(activeKeyValueForSource(provider, "environment", env)) : undefined;
        const savedHint = info.hasSaved ? hint(await storedKeyValue(store, box, provider)) : undefined;
        out[provider] = { ...info, ...(envHint ? { envHint } : {}), ...(savedHint ? { savedHint } : {}) };
      }
      return out;
    },
    async select(provider, source) {
      if (!isKeyProvider(provider)) return { ok: false, message: "Provider ini tidak memakai API key." };
      if (workspaceRoot) await syncClaudeBridgeForSource(provider as Provider, source, false, { workspaceRoot } as Parameters<typeof syncClaudeBridgeForSource>[3]);
      const switched = await selectKeySource(store, box, provider as Provider, source, env);
      if (!switched.ok) return { ok: false, message: source === "environment" ? `${KEY_ENV[provider]} belum ada di .env server.` : "Belum ada API key tersimpan. Isi dulu di Pengaturan Web." };
      models.rebindCurrent();
      await syncProviderModels(provider as Provider, undefined, { replace: true }).catch(() => undefined);
      await models.refreshCatalog(true);
      return { ok: true };
    },
  };
}
