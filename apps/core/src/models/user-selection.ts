import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import type { DynamicModelManager, ModelSelectionResult } from "./dynamic.js";
import type { ModelInfo } from "./catalog.js";
import { isProvider, validModelId, PROVIDERS, type Provider } from "./providers.js";
import { createHash } from "node:crypto";
import type { AntigravityTokenStore } from "./antigravity/token-store.js";
import type { AntigravityClient } from "./antigravity/client.js";
import { curateAntigravityModels } from "./antigravity/catalog.js";
import type { ChatGptService } from "./chatgpt/service.js";
import type { QuotaStatus } from "./rate-limit-tracker.js";
import { sharedRateLimitTracker } from "./rate-limit-tracker.js";
import { resolveModelContextBudget, resolveModelContextWindow } from "./context-window.js";
import { scopedProviderCache } from "./provider-cache.js";
import { pickTierModel, type AgentTier } from "../agents/tiers.js";

type AntigravityClientWithQuota = Pick<AntigravityClient, "models"> & Partial<Pick<AntigravityClient, "modelsWithQuota">>;
type AntigravitySelection = { readonly tokens: Pick<AntigravityTokenStore, "load">; readonly client: AntigravityClientWithQuota };

function key(scope: TrustedScope) {
  const scopeId = JSON.stringify([scope.appId, scope.tenantId ?? null, scope.actorId]);
  return "model.pref." + createHash("sha256").update(scopeId).digest("hex");
}

/** The account goes back to its default model. */
export function forgetModelChoice(store: AuthStore, scope: TrustedScope) { return store.deleteSetting(key(scope)); }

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

type SelectionInput = { provider?: string | undefined; model?: string | undefined; effort?: string | undefined;
  addModels?: string[] | undefined; removeModels?: string[] | undefined };
type SavedModel = { provider: string; model: string } | undefined;

function providerQuotaFrom(models: readonly ModelInfo[]): QuotaStatus | undefined {
  const withQuota = models.map(m => m.quota).filter((q): q is QuotaStatus => Boolean(q));
  if (!withQuota.length) return undefined;
  const minPct = Math.min(...withQuota.map(q => q.remainingPercent));
  const resetAt = withQuota.map(q => q.resetAt).find((t): t is number => t !== undefined);
  return { remainingPercent: minPct, ...(resetAt !== undefined ? { resetAt } : {}) };
}

function attachRateLimits(provider: ReturnType<DynamicModelManager["getCatalog"]>["providers"][number]) {
  const models = provider.models.map(model => {
    const rateLimit = sharedRateLimitTracker.getModelLimit(provider.id, model.id);
    return rateLimit ? { ...model, rateLimit } : model;
  });
  const providerLimit = sharedRateLimitTracker.getProviderLimit(provider.id);
  const quota = providerQuotaFrom(models);
  return { ...provider, ...(providerLimit ? { rateLimit: providerLimit } : {}), ...(quota ? { quota } : {}), models };
}

function mergeCatalogProvider(provider: ReturnType<DynamicModelManager["getCatalog"]>["providers"][number], saved: SavedModel[], scopedModels: readonly ModelInfo[]) {
  const allowedIds = scopedModels.map(m => m.id);
  const source = isScopedProvider(provider.id) ? scopedModels : provider.models;
  const models = new Map<string, ModelInfo>(source.map(model => [model.id, model]));
  for (const entry of saved) {
    if (entry && excludedModel(provider.id, entry.model, allowedIds)) continue;
    if (entry?.provider === provider.id && !models.has(entry.model)) {
      models.set(entry.model, { id: entry.model, name: entry.model, description: "Model kustom", badge: "Kustom", isCustom: true });
    }
  }
  const enriched = [...models.values()].map(model => ({
    ...model,
    contextWindow: resolveModelContextWindow(provider.id, model.id),
  }));
  if (isScopedProvider(provider.id) && scopedModels.length) {
    const { disabledReason: _reason, ...connected } = provider;
    return attachRateLimits({ ...connected, enabled: true, models: enriched });
  }
  return attachRateLimits({ ...provider, models: enriched });
}

/** Providers tied to one person's own login; an agent account cannot use them. */
export function isScopedProvider(provider: string) { return provider === "antigravity" || provider === "chatgpt"; }
function excludedModel(provider: string, model: string, available: string[]) { return isScopedProvider(provider) && !available.includes(model); }

async function antigravityModels(scope: TrustedScope, service?: AntigravitySelection): Promise<readonly ModelInfo[]> {
  if (!service || !await service.tokens.load(scope)) return [];
  const res = service.client.modelsWithQuota
    ? await service.client.modelsWithQuota(scope).catch(() => ({ ids: [] as readonly string[], quotas: new Map() }))
    : { ids: await service.client.models(scope).catch(() => []), quotas: new Map() };
  const now = Date.now();
  return curateAntigravityModels(res.ids).map(model => {
    const q = res.quotas.get(model.id);
    if (!q || q.remainingFraction === undefined) return model;
    const remainingPercent = Math.round(q.remainingFraction * 100);
    if (q.remainingFraction <= 0.02 && q.resetAt && q.resetAt > now) {
      sharedRateLimitTracker.recordExhaustedQuota({ provider: "antigravity", model: model.id, resetAt: q.resetAt, remainingPercent });
    } else if (q.remainingFraction > 0.05) {
      sharedRateLimitTracker.clear("antigravity", model.id);
    }
    return { ...model, quota: { remainingPercent, ...(q.resetAt !== undefined ? { resetAt: q.resetAt } : {}) } };
  });
}

async function validateAntigravity(scope: TrustedScope, input: SelectionInput, service?: AntigravitySelection) {
  const curated = await antigravityModels(scope, service);
  const available = curated.map(m => m.id);
  if (!available.length) return { available, error: { ok: false, code: "PROVIDER_DISABLED", message: "Hubungkan Antigravity dan pastikan model tersedia." } };
  if ([input.model, ...(input.addModels ?? [])].some(id => id && !available.includes(id.trim())))
    return { available, error: { ok: false, code: "INVALID_MODEL", message: "Model tidak tersedia atau tidak didukung di Antigravity." } };
  return { available };
}

async function chatGptModels(scope: TrustedScope, service?: ChatGptService): Promise<readonly ModelInfo[]> {
  if (!service) return [];
  const models = await service.models(scope).catch(() => []);
  return models.map(model => ({ ...model, description: "Menggunakan paket ChatGPT Anda" }));
}

async function validateChatGpt(scope: TrustedScope, input: SelectionInput, service?: ChatGptService) {
  const available = (await chatGptModels(scope, service)).map(model => model.id);
  if (!available.length) return { available, error: { ok: false, code: "PROVIDER_DISABLED", message: "Hubungkan ChatGPT dan pastikan model tersedia." } };
  if ([input.model, ...(input.addModels ?? [])].some(id => id && !available.includes(id.trim())))
    return { available, error: { ok: false, code: "INVALID_MODEL", message: "Model tidak tersedia di akun ChatGPT." } };
  return { available };
}

async function selectForUser(store: AuthStore, manager: DynamicModelManager, scope: TrustedScope, input: SelectionInput,
  previous: { provider: string; model: string; effort: string }, antigravity?: AntigravitySelection, chatgpt?: ChatGptService): Promise<ModelSelectionResult> {
  const provider = input.provider ?? previous.provider;
  const checked = await validateScopedProvider(provider, scope, input, antigravity, chatgpt);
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

async function validateScopedProvider(provider: string, scope: TrustedScope, input: SelectionInput,
  antigravity?: AntigravitySelection, chatgpt?: ChatGptService) {
  if (provider === "antigravity") return validateAntigravity(scope, input, antigravity);
  if (provider === "chatgpt") return validateChatGpt(scope, input, chatgpt);
  return undefined;
}

function getEffort(input: SelectionInput, previous: { effort: string }) { return input.effort ?? previous.effort; }

async function removeSavedModels(store: AuthStore, scope: TrustedScope, provider: string, requested?: string[]) {
  const toRemove = (requested ?? []).map(id => id.trim()).filter(Boolean);
  for (const id of toRemove) await forget(store, scope, provider, id);
  return toRemove;
}

function chooseModel(provider: string, previous: { provider: string; model: string }, input: SelectionInput,
  available: string[] | undefined, toRemove: string[], manager: DynamicModelManager) {
  if (isScopedProvider(provider) && previous.provider !== provider && !input.model) return available?.[0];
  return resolveModelChoice(input.model, previous.model, provider === previous.provider, toRemove, provider, manager);
}

export interface InheritedModel { readonly scope: TrustedScope; readonly tier: AgentTier | "parent" }
export interface UserSelectionOptions {
  readonly cacheTtlMs?: number;
  /** Accounts without a choice of their own that follow another account (agents built in Settings). */
  readonly inherit?: (scope: TrustedScope) => InheritedModel | undefined;
}

/** A subscription login belongs to one person, so an agent of that person falls back to a provider with an API key. */
function inheritedModel(source: { provider: string; model: string }, tier: InheritedModel["tier"], manager: DynamicModelManager) {
  const { current, providers } = manager.getCatalog();
  const shared = providers.find(item => item.enabled && !isScopedProvider(item.id) && item.models.length > 0);
  const keyed = shared && { provider: shared.id, model: shared.models[0]!.id };
  const parent = [source, current, keyed].find(item => item && !isScopedProvider(item.provider)) ?? source;
  return modelIdentity(pickTierModel({ tier, parent, providers }));
}

export function userModelSelection(
  store: AuthStore,
  manager: DynamicModelManager,
  antigravity?: AntigravitySelection,
  chatgpt?: ChatGptService,
  options: UserSelectionOptions = {},
) {
  const providerCache = scopedProviderCache(options.cacheTtlMs ?? 0);

  type Selection = ReturnType<DynamicModelManager["getCatalog"]>["current"];
  async function current(scope: TrustedScope): Promise<Selection> {
    const defaults = manager.getCatalog().current;
    const raw = await store.setting(key(scope));
    const source = raw ? undefined : options.inherit?.(scope);
    if (source) { const parent = await current(source.scope); return { ...parent, ...inheritedModel(parent, source.tier, manager) }; }
    const saved = raw ? modelIdentity(raw) : undefined;
    const effort = raw ? JSON.parse(raw).effort : undefined;
    return { ...defaults, ...saved, ...(effort === "low" || effort === "medium" || effort === "high" ? { effort } : {}) };
  }

  return {
    current,
    async isConfigured(scope: TrustedScope, provider: Provider, model: string) {
      if (provider === "antigravity") return Boolean(antigravity && await antigravity.tokens.load(scope));
      if (provider === "chatgpt") return Boolean(chatgpt && (await chatgpt.status(scope)).connected);
      return manager.isConfigured(provider, model);
    },
    invalidate(scope: TrustedScope) { providerCache.invalidate(key(scope)); },
    async catalog(scope: TrustedScope, forceRefresh = false) {
      const base = manager.getCatalog();
      const [savedSelection, savedRows, scoped] = await Promise.all([
        current(scope),
        store.settingsWithPrefix(modelPrefix(scope)),
        providerCache.read(key(scope), async () => {
          const [agy, gpt] = await Promise.all([antigravityModels(scope, antigravity), chatGptModels(scope, chatgpt)]);
          return { agy, chatgpt: gpt };
        }, forceRefresh),
      ]);
      const saved = savedRows.map(modelIdentity);
      const agyModels = scoped.agy;
      const chatgptCatalog = scoped.chatgpt;
      const selected = savedSelection.provider === "antigravity" && agyModels.length > 0 && !agyModels.some(m => m.id === savedSelection.model)
        ? { ...savedSelection, model: agyModels[0]!.id }
        : savedSelection;
      const currentWithWindow = {
        ...selected,
        contextWindow: resolveModelContextWindow(selected.provider, selected.model),
        targetWindow: resolveModelContextBudget(selected.provider, selected.model).windowTokens,
      };
      return { ...base, current: currentWithWindow, providers: base.providers.map(provider => mergeCatalogProvider(provider, [...saved, selected],
        provider.id === "chatgpt" ? chatgptCatalog : agyModels)) };
    },
    async select(scope: TrustedScope, input: SelectionInput) {
      providerCache.invalidate(key(scope));
      return selectForUser(store, manager, scope, input, await current(scope), antigravity, chatgpt);
    },
  };
}
