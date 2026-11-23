import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import type { DynamicModelManager } from "./dynamic.js";
import { isProvider, validModelId } from "./providers.js";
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

export function modelIdentity(value: unknown) {
  const item = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!item || typeof item !== "object") return undefined;
  const provider = Reflect.get(item, "provider");
  const model = Reflect.get(item, "model");
  if (isProvider(provider) && typeof model === "string" && validModelId(model)) return { provider, model };
  return undefined;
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
            models.set(entry.model, { id: entry.model, name: entry.model, description: "" });
          }
        }
        return { ...provider, models: [...models.values()] };
      }) };
    },
    async select(scope: TrustedScope, input: { provider?: string | undefined; model?: string | undefined; effort?: string | undefined; addModels?: string[] | undefined }) {
      const previous = await current(scope);
      const provider = input.provider ?? previous.provider;
      const model = input.model ?? (provider === previous.provider ? previous.model : undefined);
      if (provider === "ollama") await manager.refreshCatalog(true);
      const manual = input.addModels ?? [];
      const effort = input.effort ?? previous.effort;
      const failure = manual.map(id => manager.selectModel(provider, id, effort, false, true)).find(result => !result.ok);
      if (failure) return failure;
      const result = manager.selectModel(provider, model, effort, false, model !== undefined);
      if (result.current) {
        for (const id of new Set([...manual, result.current.model])) await remember(store, scope, result.current.provider, id);
        await store.saveSetting(key(scope), JSON.stringify(result.current));
      }
      return result;
    },
  };
}
