import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import type { DynamicModelManager, ModelSelectionResult } from "./dynamic.js";
import type { ModelInfo } from "./catalog.js";
import { isProvider, validModelId, PROVIDERS, type Provider } from "./providers.js";
import { createHash } from "node:crypto";
import type { AntigravityTokenStore } from "./antigravity/token-store.js";
import type { AntigravityClient } from "./antigravity/client.js";
import { curateAntigravityModels } from "./antigravity/catalog.js";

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

type AntigravitySelection = { readonly tokens: Pick<AntigravityTokenStore, "load">; readonly client: Pick<AntigravityClient, "models"> };
type SelectionInput = { provider?: string | undefined; model?: string | undefined; effort?: string | undefined;
  addModels?: string[] | undefined; removeModels?: string[] | undefined };
type SavedModel = { provider: string; model: string } | undefined;

function mergeCatalogProvider(provider: ReturnType<DynamicModelManager["getCatalog"]>["providers"][number], saved: SavedModel[], agyModels: readonly ModelInfo[]) {
  const allowedIds = agyModels.map(m => m.id);
  const source = provider.id === "antigravity" ? agyModels : provider.models;
  const models = new Map<string, ModelInfo>(source.map(model => [model.id, model]));
  for (const entry of saved) {
    if (entry && excludedModel(provider.id, entry.model, allowedIds)) continue;
    if (entry?.provider === provider.id && !models.has(entry.model)) {
      models.set(entry.model, { id: entry.model, name: entry.model, description: "Model kustom", badge: "Kustom", isCustom: true });
    }
  }
  if (provider.id === "antigravity" && agyModels.length) {
    const { disabledReason: _reason, ...connected } = provider;
    return { ...connected, enabled: true, models: [...models.values()] };
  }
  return { ...provider, models: [...models.values()] };
}

function excludedModel(provider: string, model: string, available: string[]) { return provider === "antigravity" && !available.includes(model); }

async function antigravityModels(scope: TrustedScope, service?: AntigravitySelection): Promise<readonly ModelInfo[]> {
  if (!service || !await service.tokens.load(scope)) return [];
  const raw = await service.client.models(scope).catch(() => []);
  return curateAntigravityModels(raw);
}

async function validateAntigravity(scope: TrustedScope, input: SelectionInput, service?: AntigravitySelection) {
  const curated = await antigravityModels(scope, service);
  const available = curated.map(m => m.id);
  if (!available.length) return { available, error: { ok: false, code: "PROVIDER_DISABLED", message: "Hubungkan Antigravity dan pastikan model tersedia." } };
  if ([input.model, ...(input.addModels ?? [])].some(id => id && !available.includes(id.trim())))
    return { available, error: { ok: false, code: "INVALID_MODEL", message: "Model tidak tersedia atau tidak didukung di Antigravity." } };
  return { available };
}

async function selectForUser(store: AuthStore, manager: DynamicModelManager, scope: TrustedScope, input: SelectionInput,
  previous: { provider: string; model: string; effort: string }, antigravity?: AntigravitySelection): Promise<ModelSelectionResult> {
  const provider = input.provider ?? previous.provider;
  const checked = provider === "antigravity" ? await validateAntigravity(scope, input, antigravity) : undefined;
  if (checked?.error) return checked.error;
  if (provider === "ollama") await manager.refreshCatalog(true);
  const toRemove = await removeSavedModels(store, scope, provider, input.removeModels);
  const manual = (input.addModels ?? []).map(id => id.trim()).filter(Boolean);
  const effort = getEffort(input, previous);
  const failure = manual.map(id => manager.selectModel(provider, id, effort, false, true)).find(result => !result.ok);
  if (failure) return failure;
  const model = chooseModel(provider, previous, input, checked?.available, toRemove, manager);
  const result = manager.selectModel(provider, model, effort, false, model !== undefined);
  if (result.current) await persistModelChoice(store, scope, manual, toRemove, result.current);
  return result;
}

function getEffort(input: SelectionInput, previous: { effort: string }) { return input.effort ?? previous.effort; }

async function removeSavedModels(store: AuthStore, scope: TrustedScope, provider: string, requested?: string[]) {
  const toRemove = (requested ?? []).map(id => id.trim()).filter(Boolean);
  for (const id of toRemove) await forget(store, scope, provider, id);
  return toRemove;
}

function chooseModel(provider: string, previous: { provider: string; model: string }, input: SelectionInput,
  available: string[] | undefined, toRemove: string[], manager: DynamicModelManager) {
  if (provider === "antigravity" && previous.provider !== provider && !input.model) return available?.[0];
  return resolveModelChoice(input.model, previous.model, provider === previous.provider, toRemove, provider, manager);
}

export function userModelSelection(store: AuthStore, manager: DynamicModelManager, antigravity?: AntigravitySelection) {
  async function current(scope: TrustedScope) {
    const defaults = manager.getCatalog().current;
    const raw = await store.setting(key(scope));
    const saved = raw ? modelIdentity(raw) : undefined;
    const effort = raw ? JSON.parse(raw).effort : undefined;
    return { ...defaults, ...saved, ...(effort === "low" || effort === "medium" || effort === "high" ? { effort } : {}) };
  }

  return {
    current,
    async isConfigured(scope: TrustedScope, provider: Provider, model: string) {
      if (provider === "antigravity") return Boolean(antigravity && await antigravity.tokens.load(scope));
      return manager.isConfigured(provider, model);
    },
    async catalog(scope: TrustedScope) {
      const base = manager.getCatalog();
      const savedSelection = await current(scope);
      const saved = (await store.settingsWithPrefix(modelPrefix(scope))).map(modelIdentity);
      const agyModels = await antigravityModels(scope, antigravity);
      const selected = savedSelection.provider === "antigravity" && agyModels.length > 0 && !agyModels.some(m => m.id === savedSelection.model)
        ? { ...savedSelection, model: agyModels[0]!.id }
        : savedSelection;
      return { ...base, current: selected, providers: base.providers.map(provider => mergeCatalogProvider(provider, [...saved, selected], agyModels)) };
    },
    async select(scope: TrustedScope, input: SelectionInput) {
      return selectForUser(store, manager, scope, input, await current(scope), antigravity);
    },
  };
}
