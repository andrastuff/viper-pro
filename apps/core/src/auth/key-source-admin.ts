import type { SecretBox } from "./crypto.js";
import type { AuthStore } from "./store.js";
import { activeKeyValueForSource, keySources, selectKeySource, storedKeyValue, KEY_ENV, type KeyProvider, type KeySource } from "./model-keys.js";
import { syncClaudeBridgeForSource } from "./model-detect.js";
import { getClaudeBridge } from "../integrations/claude/routes.js";
import { syncProviderModels } from "../models/sync.js";
import type { DynamicModelManager } from "../models/dynamic.js";
import type { Provider } from "../models/providers.js";

/**
 * One provider's key options for chat channels: which source is active, which exist, and a last-4 hint per source
 * (never the key). "oauth" is Claude Pro on a subscription: no key at all, the local bridge carries the account token.
 */
export interface KeySourceChoice {
  readonly active: "environment" | "saved" | "oauth" | "missing" | "not_required";
  readonly hasEnv: boolean;
  readonly hasSaved: boolean;
  readonly hasOauth: boolean;
  readonly envHint?: string;
  readonly savedHint?: string;
}

/** Sources a chat channel may switch to: an API key (env/saved) or the Claude Pro subscription (oauth). */
export type KeySourcePick = KeySource | "oauth";

export interface KeySourceAdmin {
  list(): Promise<Record<string, KeySourceChoice>>;
  select(provider: string, source: KeySourcePick): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
}

const hint = (value: string | undefined) => value && value.length >= 12 ? `…${value.slice(-4)}` : undefined;
const isKeyProvider = (provider: string): provider is KeyProvider => Object.hasOwn(KEY_ENV, provider);

type RebindableModels = Pick<DynamicModelManager, "rebindCurrent" | "refreshCatalog">;

/**
 * Claude Pro on the subscription: connected when the integration holds a token, active when its local bridge carries
 * requests (authMode claude_pro). Read-only, and never thrown: a key list must not fail because this is unavailable.
 */
function claudeState(workspaceRoot: string | undefined): { connected: boolean; active: boolean } {
  if (!workspaceRoot) return { connected: false, active: false };
  try {
    const { manager, bridge } = getClaudeBridge(workspaceRoot);
    const creds = manager.getCredentials();
    const connected = Boolean(creds?.accessToken);
    return { connected, active: connected && creds?.authMode !== "api_key" && bridge.isRunning };
  } catch {
    return { connected: false, active: false };
  }
}

/** Switches Anthropic back to the Claude Pro subscription: start the bridge, then rebind the active model to it. */
async function selectOauth(provider: string, models: RebindableModels, workspaceRoot: string | undefined) {
  if (provider !== "anthropic") return { ok: false as const, message: "Hanya Anthropic yang punya mode Claude Pro." };
  if (!workspaceRoot) return { ok: false as const, message: "Claude Pro belum tersedia di server ini." };
  try {
    const { manager, bridge } = getClaudeBridge(workspaceRoot);
    if (!manager.getCredentials()?.accessToken) {
      return { ok: false as const, message: "Akun Claude Pro belum terhubung. Hubungkan dulu di Pengaturan Web." };
    }
    await manager.setAuthMode("claude_pro");
    await bridge.start();
    models.rebindCurrent();
    await models.refreshCatalog(true);
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, message: error instanceof Error ? error.message : "Claude Pro tidak dapat diaktifkan." };
  }
}

/**
 * Same switch as Settings → Model (model.key_source.<provider>), for Telegram: server-wide, so the HTTP route lets only a
 * model manager (owner/verified operator) use it. Switching rebinds the active model and refreshes that provider's list.
 */
export function keySourceAdmin(store: AuthStore, box: SecretBox, models: RebindableModels,
  workspaceRoot?: string, env: NodeJS.ProcessEnv = process.env): KeySourceAdmin {
  async function describe(provider: KeyProvider, info: Awaited<ReturnType<typeof keySources>>[string]): Promise<KeySourceChoice> {
    const envHint = info.hasEnv ? hint(activeKeyValueForSource(provider, "environment", env)) : undefined;
    const savedHint = info.hasSaved ? hint(await storedKeyValue(store, box, provider)) : undefined;
    const claude = provider === "anthropic" ? claudeState(workspaceRoot) : null;
    return { ...info, ...(envHint ? { envHint } : {}), ...(savedHint ? { savedHint } : {}),
      hasOauth: Boolean(claude?.connected), ...(claude?.active ? { active: "oauth" as const } : {}) };
  }

  return {
    async list() {
      const sources = await keySources(store, box, env);
      const out: Record<string, KeySourceChoice> = {};
      for (const [provider, info] of Object.entries(sources)) {
        if (!isKeyProvider(provider)) { out[provider] = { ...info, hasOauth: false }; continue; }
        out[provider] = await describe(provider, info);
      }
      return out;
    },
    async select(provider, source) {
      if (source === "oauth") return selectOauth(provider, models, workspaceRoot);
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
