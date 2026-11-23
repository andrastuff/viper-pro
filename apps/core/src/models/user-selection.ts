import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import type { DynamicModelManager } from "./dynamic.js";
import { isProvider, validModelId } from "./providers.js";

function key(scope: TrustedScope) {
  const scopeId = JSON.stringify([scope.appId, scope.tenantId ?? null, scope.actorId]);
  return "model.pref." + createHash("sha256").update(scopeId).digest("hex");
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
    async select(scope: TrustedScope, input: { provider?: string | undefined; model?: string | undefined; effort?: string | undefined }) {
      const previous = await current(scope);
      const provider = input.provider ?? previous.provider;
      const model = input.model ?? (provider === previous.provider ? previous.model : undefined);
      if (provider === "ollama") await manager.refreshCatalog(true);
      const result = manager.selectModel(provider, model, input.effort ?? previous.effort, false);
      if (result.current) await store.saveSetting(key(scope), JSON.stringify(result.current));
      return result;
    },
  };
}
import { createHash } from "node:crypto";
