import fs from "node:fs";
import path from "node:path";
import type { Clock, RunEffortLookup } from "viper-engine";
import { createProModelBinding, parseProModelConfig } from "./binding.js";
import { getProviderCatalog, type ModelCatalog } from "./catalog.js";
import { firstExisting } from "../config/app-root.js";

export type SupportedProvider = "anthropic" | "gemini" | "openai";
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

function resolveInitialModel(provider: SupportedProvider): string {
  if (provider === "gemini") return process.env.VIPER_GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  if (provider === "openai") return process.env.VIPER_OPENAI_MODEL?.trim() || "gpt-4o";
  return process.env.VIPER_MODEL?.trim() || "claude-opus-5-5";
}

function checkProviderAvailable(provider: SupportedProvider): string | null {
  if (provider === "anthropic" && !process.env.ANTHROPIC_API_KEY?.trim()) {
    return "ANTHROPIC_API_KEY belum dikonfigurasi di .env";
  }
  if (provider === "gemini" && !process.env.GEMINI_API_KEY?.trim()) {
    return "GEMINI_API_KEY belum dikonfigurasi di .env";
  }
  if (provider === "openai" && !process.env.OPENAI_API_KEY?.trim()) {
    return "OPENAI_API_KEY belum dikonfigurasi di .env";
  }
  return null;
}

function defaultModelFor(provider: SupportedProvider): string {
  if (provider === "gemini") return "gemini-3.5-flash-lite";
  if (provider === "openai") return "gpt-4o";
  return "claude-opus-5-5";
}

function validateProviderSelection(provider: string | undefined, current: SupportedProvider): { ok: true; provider: SupportedProvider } | { ok: false; code: string; message: string } {
  const prov = (provider?.trim().toLowerCase() as SupportedProvider) || current;
  if (prov !== "anthropic" && prov !== "gemini" && prov !== "openai") {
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

const KEY_NAMES: Readonly<Record<SupportedProvider, string>> = { anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY" };

export class DynamicModelManager {
  private activeProvider: SupportedProvider;
  private activeModel: string;
  private activeEffort: SupportedEffort;
  private currentBinding: ModelBinding;
  private readonly clock: Clock;
  private readonly runEffort: RunEffortLookup | undefined;

  constructor(clock: Clock, runEffort?: RunEffortLookup | undefined) {
    this.clock = clock;
    this.runEffort = runEffort;
    this.activeProvider = (process.env.VIPER_MODEL_PROVIDER?.trim().toLowerCase() as SupportedProvider) || "anthropic";
    this.activeEffort = (process.env.VIPER_MODEL_EFFORT?.trim() as SupportedEffort) || "medium";
    this.activeModel = resolveInitialModel(this.activeProvider);
    this.currentBinding = this.instantiateBinding(this.activeProvider, this.activeModel);
  }

  /** Provider API key present for the active provider (false = model calls fail until a key is set). */
  public configured(): boolean { return Boolean(process.env[KEY_NAMES[this.activeProvider]]?.trim()); }

  private instantiateBinding(provider: SupportedProvider, model: string): ModelBinding {
    const keyName = KEY_NAMES[provider];
    const virtualEnv: Record<string, string | undefined> = {
      ...process.env,
      // No key yet (set in the setup wizard or .env later): bind anyway; calls fail as unauthenticated until then.
      ...(process.env[keyName]?.trim() ? {} : { [keyName]: "not-configured" }),
      VIPER_MODEL_PROVIDER: provider,
      ...(provider === "gemini" ? { VIPER_GEMINI_MODEL: model } : {}),
      ...(provider === "anthropic" ? { VIPER_MODEL: model } : {}),
      ...(provider === "openai" ? { VIPER_OPENAI_MODEL: model } : {}),
    };
    const parsedConfig = parseProModelConfig(virtualEnv);
    if (this.runEffort) {
      return createProModelBinding(parsedConfig, this.clock, this.runEffort);
    }
    return createProModelBinding(parsedConfig, this.clock);
  }

  public getCatalog(): ModelCatalog {
    return getProviderCatalog(this.activeProvider, this.activeModel, this.activeEffort);
  }

  public selectModel(provider?: string, model?: string, effort?: string): ModelSelectionResult {
    const provRes = validateProviderSelection(provider, this.activeProvider);
    if (!provRes.ok) return provRes;
    const effRes = validateEffortSelection(effort, this.activeEffort);
    if (!effRes.ok) return effRes;
    const mod = model?.trim() || defaultModelFor(provRes.provider);
    const modRes = this.validateModel(provRes.provider, mod);
    if (!modRes.ok) return modRes;
    return this.applyModelSelection(provRes.provider, mod, effRes.effort);
  }

  /**
   * Anthropic/Gemini models must be in the catalog: a stale id (e.g. a retired model offered by an outdated UI
   * fallback list) would otherwise be persisted to .env and fail every run with a provider 404.
   * OpenAI stays open because compatible endpoints use their own model names.
   */
  private validateModel(provider: SupportedProvider, model: string): { ok: true } | { ok: false; code: string; message: string } {
    if (provider === "openai") return { ok: true };
    const known = this.getCatalog().providers.find(item => item.id === provider)?.models.map(item => item.id) ?? [];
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
      void persistEnvSelection(prov, mod, eff);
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
}

async function persistEnvSelection(provider: string, model: string, effort?: string): Promise<void> {
  try {
    const envPath = firstExisting(".env"); // the .env that was loaded: app root first (monorepo), then cwd
    if (!envPath) return;
    const modelKey = provider === "gemini" ? "VIPER_GEMINI_MODEL" : provider === "openai" ? "VIPER_OPENAI_MODEL" : "VIPER_MODEL";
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
