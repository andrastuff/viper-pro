import fs from "node:fs";
import path from "node:path";
import type { Clock, RunEffortLookup, EngineModel } from "viper-engine";
import { createProModelBinding, FallbackModelGateway, parseFallbackSpecs, parseProModelConfig, withRateLimitTracking, type FallbackTarget } from "./binding.js";
import { getProviderCatalog, type ModelCatalog, type ModelInfo } from "./catalog.js";
import { firstExisting } from "../config/app-root.js";
import { listOllamaModels, matchesOllamaModel } from "./ollama.js";
import { isProvider, providerFrom, providerModel, PROVIDERS, validModelId, type Provider } from "./providers.js";
import { fetchRemoteModels } from "./remote.js";
import { ResilientModelGateway } from "./resilient-gateway.js";

export type SupportedProvider = Provider;
export type SupportedEffort = "low" | "medium" | "high";
type ModelBinding = ReturnType<typeof createProModelBinding>;

export interface ModelSelectionResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly message?: string;
  readonly current?: {
    readonly provider: SupportedProvider;
    readonly model: string;
    readonly effort: SupportedEffort;
  };
}

function checkProviderAvailable(provider: SupportedProvider): string | null {
  const key = PROVIDERS[provider].keyEnv;
  return key && !process.env[key]?.trim() ? `${key} belum dikonfigurasi` : null;
}

function validateProviderSelection(provider: string | undefined, current: SupportedProvider): { ok: true; provider: SupportedProvider } | { ok: false; code: string; message: string } {
  const prov = provider?.trim().toLowerCase() || current;
  if (!isProvider(prov)) {
    return { ok: false, code: "INVALID_PROVIDER", message: `Provider '${provider}' tidak didukung` };
  }
  const disabledReason = checkProviderAvailable(prov);
  if (disabledReason) {
    return { ok: false, code: "PROVIDER_DISABLED", message: disabledReason };
  }
  return { ok: true, provider: prov };
}

function validateEffortSelection(effort: string | undefined, current: SupportedEffort): { ok: true; effort: SupportedEffort } | { ok: false; code: string; message: string } {
  const eff = (effort?.trim() as SupportedEffort) || current;
  if (eff !== "low" && eff !== "medium" && eff !== "high") {
    return { ok: false, code: "INVALID_EFFORT", message: "Effort level tidak valid (pilih low, medium, atau high)" };
  }
  return { ok: true, effort: eff };
}

export class DynamicModelManager {
  private activeProvider: SupportedProvider;
  private activeModel: string;
  private activeEffort: SupportedEffort;
  private currentBinding: ModelBinding;
  private readonly clock: Clock;
  private readonly runEffort: RunEffortLookup | undefined;
  private dynamicModels: Partial<Record<SupportedProvider, readonly ModelInfo[]>> = {};
  private refreshPromise: Promise<void> | undefined;
  private catalogExpiresAt = 0;
  private pendingWrite = Promise.resolve();

  constructor(clock: Clock, runEffort?: RunEffortLookup | undefined, private readonly antigravity?: EngineModel["gateway"],
    private readonly chatgpt?: EngineModel["gateway"]) {
    this.clock = clock;
    this.runEffort = runEffort;
    this.activeProvider = providerFrom(process.env);
    this.activeEffort = (process.env.VIPER_MODEL_EFFORT?.trim() as SupportedEffort) || "medium";
    this.activeModel = providerModel(this.activeProvider, process.env);
    this.currentBinding = this.instantiateBinding(this.activeProvider, this.activeModel);
  }

  /** Provider API key present for the active provider (false = model calls fail until a key is set). */
  public configured(): boolean {
    return this.isConfigured(this.activeProvider, this.activeModel);
  }

  public isConfigured(provider: Provider, model: string): boolean {
    if (provider === "ollama") return this.dynamicModels.ollama?.some(m => matchesOllamaModel(m.id, model)) ?? false;
    return checkProviderAvailable(provider) === null;
  }

  private bridgeBinding(provider: "chatgpt" | "antigravity", model: string, bridge: EngineModel["gateway"] | undefined, label: string): ModelBinding {
    if (!bridge) throw new Error(`${label} is not configured`);
    return { provider, model, gateway: new ResilientModelGateway(withRateLimitTracking(provider, bridge), this.clock) };
  }

  private instantiateBaseBinding(provider: SupportedProvider, model: string): ModelBinding {
    if (provider === "chatgpt") return this.bridgeBinding("chatgpt", model, this.chatgpt, "ChatGPT plan");
    if (provider === "antigravity") return this.bridgeBinding("antigravity", model, this.antigravity, "Antigravity");
    const entry = PROVIDERS[provider];
    const keyName = entry.keyEnv;
    const virtualEnv: Record<string, string | undefined> = {
      ...process.env,
      // No key yet (set in the setup wizard or .env later): bind anyway; calls fail as unauthenticated until then.
      ...(keyName && !process.env[keyName]?.trim() ? { [keyName]: "not-configured" } : {}),
      VIPER_MODEL_PROVIDER: provider,
      [entry.modelEnv]: model,
    };
    const parsedConfig = parseProModelConfig(virtualEnv);
    if (this.runEffort) {
      return createProModelBinding(parsedConfig, this.clock, this.runEffort);
    }
    return createProModelBinding(parsedConfig, this.clock);
  }

  private instantiateBinding(provider: SupportedProvider, model: string): ModelBinding {
    const primary = this.instantiateBaseBinding(provider, model);
    const specs = parseFallbackSpecs(provider, model, process.env.VIPER_MODEL_FALLBACK_TARGETS);
    const targets: FallbackTarget[] = [];
    for (const spec of specs) {
      if (!(spec.provider in PROVIDERS)) continue;
      const fbProvider = spec.provider as SupportedProvider;
      if (fbProvider !== provider && !this.isConfigured(fbProvider, spec.model)) continue;
      try {
        const fbBinding = this.instantiateBaseBinding(fbProvider, spec.model);
        targets.push({ provider: fbProvider, model: spec.model, gateway: fbBinding.gateway });
      } catch {
        // Ignore unconfigured fallback target
      }
    }
    if (targets.length === 0) return primary;
    return Object.freeze({
      ...primary,
      gateway: new FallbackModelGateway(provider, primary.gateway, targets),
    });
  }

  public rebindCurrent(): void {
    this.currentBinding = this.instantiateBinding(this.activeProvider, this.activeModel);
  }

  public getCatalog(): ModelCatalog {
    return getProviderCatalog(this.activeProvider, this.activeModel, this.activeEffort, this.dynamicModels);
  }

  public async refreshCatalog(force = false): Promise<void> {
    if (!force && Date.now() < this.catalogExpiresAt) return;
    this.refreshPromise ??= this.doRefreshCatalog().finally(() => { this.refreshPromise = undefined; });
    await this.refreshPromise;
  }

  private async doRefreshCatalog(): Promise<void> {
    const providers: SupportedProvider[] = ["anthropic", "gemini", "openai", "qwen", "deepseek", "ollama"];
    const results = await Promise.allSettled(providers.map(async (p) => {
      if (p === "ollama") {
        const ollama = await listOllamaModels();
        if (!ollama) return { p, models: null };
        return { p, models: ollama.map(id => ({ id, name: id, description: "Model Ollama lokal" })) };
      }
      return { p, models: await fetchRemoteModels(p) };
    }));
    for (const res of results) {
      if (res.status === "fulfilled" && res.value.models) {
        this.dynamicModels[res.value.p] = res.value.models;
      }
    }
    this.catalogExpiresAt = Date.now() + 60_000;
  }

  public selectModel(provider?: string, model?: string, effort?: string, persist = true, manual = false): ModelSelectionResult {
    const provRes = validateProviderSelection(provider, this.activeProvider);
    if (!provRes.ok) return provRes;
    const effRes = validateEffortSelection(effort, this.activeEffort);
    if (!effRes.ok) return effRes;
    const mod = model?.trim() || (provRes.provider === this.activeProvider ? this.activeModel : PROVIDERS[provRes.provider].defaultModel);
    const modRes = this.validateModel(provRes.provider, mod, manual);
    if (!modRes.ok) return modRes;
    if (!persist) return { ok: true, current: { provider: provRes.provider, model: mod, effort: effRes.effort } };
    return this.applyModelSelection(provRes.provider, mod, effRes.effort);
  }

  /**
   * Anthropic/Gemini models must be in the catalog: a stale id (e.g. a retired model offered by an outdated UI
   * fallback list) would otherwise be persisted to .env and fail every run with a provider 404.
   * OpenAI stays open because compatible endpoints use their own model names.
   */
  private validateModel(provider: SupportedProvider, model: string, manual = false): { ok: true } | { ok: false; code: string; message: string } {
    if (!validModelId(model)) return { ok: false, code: "INVALID_MODEL", message: "Model ID tidak valid." };
    const known = this.getCatalog().providers.find(item => item.id === provider)?.models.map(item => item.id) ?? [];
    if (provider === "ollama") return known.some(id => matchesOllamaModel(id, model)) ? { ok: true }
      : { ok: false, code: "INVALID_MODEL", message: "Model tidak ditemukan. Pastikan Ollama berjalan dan model sudah terpasang." };
    if (manual || PROVIDERS[provider].customModel) return { ok: true };
    return known.includes(model) ? { ok: true }
      : { ok: false, code: "INVALID_MODEL", message: `Model '${model}' tidak tersedia untuk ${provider}. Pilihan: ${known.join(", ")}` };
  }

  private applyModelSelection(prov: SupportedProvider, mod: string, eff: SupportedEffort): ModelSelectionResult {
    try {
      const newBinding = this.instantiateBinding(prov, mod);
      this.activeProvider = prov;
      this.activeModel = mod;
      this.activeEffort = eff;
      this.currentBinding = newBinding;
      this.pendingWrite = this.pendingWrite.then(() => persistEnvSelection(prov, mod, eff));
      return { ok: true, current: { provider: prov, model: mod, effort: eff } };
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Gagal menginisialisasi model binding";
      return { ok: false, code: "INITIALIZATION_FAILED", message: msg };
    }
  }

  public getBinding(): { readonly provider: string; readonly model: string; readonly gateway: ModelBinding["gateway"] } {
    const manager = this;
    return {
      get provider() { return manager.activeProvider; },
      get model() { return manager.activeModel; },
      gateway: {
        get capabilities() { return manager.currentBinding.gateway.capabilities; },
        generate: (req, opts) => {
          const effectiveReq = req.model !== manager.activeModel ? { ...req, model: manager.activeModel } : req;
          return manager.currentBinding.gateway.generate(effectiveReq, opts);
        },
      },
    };
  }

  public resolveRunModel(pinned?: { readonly provider: string; readonly model: string }): ModelBinding {
    if (!pinned) return this.currentBinding;
    if (!isProvider(pinned.provider)) throw new Error("Provider checkpoint tidak didukung");
    return this.instantiateBinding(pinned.provider, pinned.model);
  }
}

async function persistEnvSelection(provider: Provider, model: string, effort?: string): Promise<void> {
  try {
    const envPath = firstExisting(".env"); // the .env that was loaded: app root first (monorepo), then cwd
    if (!envPath) return;
    const modelKey = PROVIDERS[provider].modelEnv;
    let content = await fs.promises.readFile(envPath, "utf8");
    content = setEnvLine(content, "VIPER_MODEL_PROVIDER", provider);
    content = setEnvLine(content, modelKey, model);
    if (effort) content = setEnvLine(content, "VIPER_MODEL_EFFORT", effort);
    await fs.promises.writeFile(envPath, content, "utf8");
  } catch {
    // Non-fatal if .env cannot be rewritten
  }
}

/** Replaces KEY=... or appends it, so a choice persists even when a lean .env omits the line. */
export function setEnvLine(content: string, key: string, value: string): string {
  const line = new RegExp(`^${key}=[^\\r\\n]*`, "m"); // not .*: it would eat the \r of a CRLF line
  if (line.test(content)) return content.replace(line, `${key}=${value}`);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  return content + (content === "" || content.endsWith("\n") ? "" : eol) + `${key}=${value}${eol}`;
}
