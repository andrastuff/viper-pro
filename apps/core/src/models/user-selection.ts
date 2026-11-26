import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import type { DynamicModelManager } from "./dynamic.js";
import { isProvider, validModelId, PROVIDERS, type Provider } from "./providers.js";
import { createHash } from "node:crypto";

function key(scope: TrustedScope) {
  const scopeId = JSON.stringify([scope.appId, scope.tenantId ?? null, scope.actorId]);
  return "model.pref." + createHash("sha256").update(scopeId).digest("hex");
}

const modelPrefix = (scope: TrustedScope) => "model.list." + key(scope).slice(-64, -32) + ".";

async function remember(store: AuthStore, scope: TrustedScope, provider: string, model: string) {
  const value = JSON.stringify({ provider, model });
  const suffix = createHash("sha256").update(value).digest("hex").slice(0, 32);
  await store.saveSetting(modelPrefix(scope) + suffix, value);
}

async function forget(store: AuthStore, scope: TrustedScope, provider: string, model: string) {
  const value = JSON.stringify({ provider, model });
  const suffix = createHash("sha256").update(value).digest("hex").slice(0, 32);
  await store.deleteSetting(modelPrefix(scope) + suffix);
}

export function modelIdentity(value: unknown) {
  const item = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!item || typeof item !== "object") return undefined;
  const provider = Reflect.get(item, "provider");
  const model = Reflect.get(item, "model");
  if (isProvider(provider) && typeof model === "string" && validModelId(model)) return { provider, model };
  return undefined;
}

function fallbackModel(provider: string, manager: DynamicModelManager): string | undefined {
  const byProvider = PROVIDERS[provider as Provider]?.defaultModel;
  if (byProvider) return byProvider;
  return manager.getCatalog().providers.find(p => p.id === provider)?.models[0]?.id;
}

function resolveModelChoice(
  inputModel: string | undefined,
  previousModel: string | undefined,
  sameProvider: boolean,
  toRemove: readonly string[],
  provider: string,
  manager: DynamicModelManager,
): string | undefined {
  const chosen = inputModel ?? (sameProvider ? previousModel : undefined);
  if (chosen && toRemove.includes(chosen)) return fallbackModel(provider, manager);
  return chosen;
}

async function persistModelChoice(
  store: AuthStore,
  scope: TrustedScope,
  manual: readonly string[],
  toRemove: readonly string[],
  current: { provider: string; model: string },
) {
  for (const id of new Set([...manual, current.model])) {
    if (!toRemove.includes(id)) await remember(store, scope, current.provider, id);
  }
  await store.saveSetting(key(scope), JSON.stringify(current));
}

export function userModelSelection(store: AuthStore, manager: DynamicModelManager) {
  async function current(scope: TrustedScope) {
    const defaults = manager.getCatalog().current;
    const raw = await store.setting(key(scope));
    const saved = raw ? modelIdentity(raw) : undefined;
    const effort = raw ? JSON.parse(raw).effort : undefined;
    return { ...defaults, ...saved, ...(effort === "low" || effort === "medium" || effort === "high" ? { effort } : {}) };
  }

  return {
    current,
    async catalog(scope: TrustedScope) {
      const base = manager.getCatalog();
      const selected = await current(scope);
      const saved = (await store.settingsWithPrefix(modelPrefix(scope))).map(modelIdentity);
      return { ...base, current: selected, providers: base.providers.map(provider => {
        const models = new Map(provider.models.map(model => [model.id, model]));
        for (const entry of [...saved, selected]) {
          if (entry?.provider === provider.id && !models.has(entry.model)) {
            models.set(entry.model, { id: entry.model, name: entry.model, description: "Model kustom", badge: "Kustom", isCustom: true });
          }
        }
        return { ...provider, models: [...models.values()] };
      }) };
    },
    async select(scope: TrustedScope, input: {
      provider?: string | undefined;
      model?: string | undefined;
      effort?: string | undefined;
      addModels?: string[] | undefined;
      removeModels?: string[] | undefined;
    }) {
      const previous = await current(scope);
      const provider = input.provider ?? previous.provider;
      if (provider === "ollama") await manager.refreshCatalog(true);
      const toRemove = (input.removeModels ?? []).map(id => id.trim()).filter(Boolean);
      for (const id of toRemove) await forget(store, scope, provider, id);

      const manual = (input.addModels ?? []).map(id => id.trim()).filter(Boolean);
      const effort = input.effort ?? previous.effort;
      const failure = manual.map(id => manager.selectModel(provider, id, effort, false, true)).find(result => !result.ok);
      if (failure) return failure;

      const model = resolveModelChoice(input.model, previous.model, provider === previous.provider, toRemove, provider, manager);
      const result = manager.selectModel(provider, model, effort, false, model !== undefined);
      if (result.current) await persistModelChoice(store, scope, manual, toRemove, result.current);
      return result;
    },
  };
}
