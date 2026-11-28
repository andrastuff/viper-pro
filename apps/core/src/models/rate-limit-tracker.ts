import fs from "node:fs";
import path from "node:path";
import { firstExisting } from "../config/app-root.js";

export interface RateLimitInfo {
  readonly limited: boolean;
  readonly resetAt?: number;
  readonly retryAfterSec?: number;
  readonly exactReset?: boolean;
  readonly remainingPercent?: number;
  readonly reason?: string;
}

export interface QuotaStatus {
  readonly remainingPercent: number;
  readonly resetAt?: number;
}

interface LimitEntry {
  readonly provider: string;
  readonly model?: string;
  readonly resetAt: number;
  readonly exactReset: boolean;
  readonly remainingPercent?: number;
  readonly reason: string;
  readonly recordedAt: number;
}

const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const UNIT_MS: Readonly<Record<string, number>> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 };

function sumDurationUnits(spec: string): number {
  let total = 0;
  for (const part of spec.matchAll(/(\d+)\s*([dhms])/gi)) {
    total += Number(part[1]) * (UNIT_MS[part[2]!.toLowerCase()] ?? 0);
  }
  return Math.min(total, MAX_COOLDOWN_MS);
}

/** Extracts reset delay in milliseconds from Antigravity/Google/HTTP rate-limit messages. */
export function parseResetDelayMs(message?: string, fallbackMs = DEFAULT_COOLDOWN_MS): { readonly ms: number; readonly exact: boolean } {
  if (!message) return { ms: fallbackMs, exact: false };
  const compound = message.match(/(?:resets?\s+in|try\s+again\s+in|wait)\s+((?:\d+\s*[dhms]\s*)+)/i);
  const ms = compound?.[1] ? sumDurationUnits(compound[1]) : 0;
  if (ms > 0) return { ms, exact: true };
  const secMatch = message.match(/retry[- ]after[:\s]+(\d+)\s*s?/i);
  const secMs = secMatch?.[1] ? Number(secMatch[1]) * 1000 : 0;
  if (secMs > 0) return { ms: Math.min(secMs, MAX_COOLDOWN_MS), exact: true };
  return { ms: fallbackMs, exact: false };
}

function summarizeReason(message?: string): string {
  if (!message) return "Kuota / rate limit tercapai (HTTP 429)";
  if (/individual quota reached|resource_exhausted/i.test(message)) return "Kuota akun tercapai (HTTP 429)";
  return "Rate limit tercapai (HTTP 429)";
}

function resolveDefaultStateFile(): string | undefined {
  const viperDir = firstExisting(".viper");
  return viperDir ? path.join(viperDir, "state", "model-rate-limits.json") : undefined;
}

/** Tracks active provider and model HTTP 429 cooldowns/reset windows in memory with optional disk persistence. */
export class ModelRateLimitTracker {
  private readonly modelEntries = new Map<string, LimitEntry>();
  private readonly providerEntries = new Map<string, LimitEntry>();

  constructor(private readonly now: () => number = () => Date.now(), private readonly stateFile?: string) {
    this.hydrate();
  }

  private key(provider: string, model: string): string {
    return `${provider}::${model}`;
  }

  private hydrateList(items: readonly LimitEntry[] | undefined, isModel: boolean): void {
    const now = this.now();
    for (const e of items ?? []) {
      if (!e?.provider || e.resetAt <= now) continue;
      if (isModel && e.model) this.modelEntries.set(this.key(e.provider, e.model), e);
      else if (!isModel) this.providerEntries.set(e.provider, e);
    }
  }

  private hydrate(): void {
    if (!this.stateFile) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.stateFile, "utf8")) as { models?: LimitEntry[]; providers?: LimitEntry[] };
      this.hydrateList(parsed.models, true);
      this.hydrateList(parsed.providers, false);
    } catch { /* Missing or corrupt file starts fresh */ }
  }

  private flush(): void {
    if (!this.stateFile) return;
    try {
      const now = this.now();
      const models = [...this.modelEntries.values()].filter(e => e.resetAt > now);
      const providers = [...this.providerEntries.values()].filter(e => e.resetAt > now);
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify({ models, providers }), "utf8");
    } catch { /* Non-fatal persistence failure */ }
  }

  private toView(entry: LimitEntry | undefined): RateLimitInfo | undefined {
    if (!entry || entry.resetAt <= this.now()) return undefined;
    return {
      limited: true,
      resetAt: entry.resetAt,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - this.now()) / 1000)),
      exactReset: entry.exactReset,
      ...(entry.remainingPercent !== undefined ? { remainingPercent: entry.remainingPercent } : {}),
      reason: entry.reason,
    };
  }

  record(input: { readonly provider: string; readonly model?: string; readonly message?: string }): void {
    const now = this.now();
    const { ms, exact } = parseResetDelayMs(input.message);
    const entry: LimitEntry = {
      provider: input.provider,
      ...(input.model ? { model: input.model } : {}),
      resetAt: now + ms,
      exactReset: exact,
      reason: summarizeReason(input.message),
      recordedAt: now,
    };
    if (input.model) this.modelEntries.set(this.key(input.provider, input.model), entry);
    this.providerEntries.set(input.provider, entry);
    this.flush();
  }

  recordExhaustedQuota(input: { readonly provider: string; readonly model: string; readonly resetAt: number; readonly remainingPercent: number }): void {
    const now = this.now();
    if (input.resetAt <= now) return;
    const entry: LimitEntry = {
      provider: input.provider,
      model: input.model,
      resetAt: input.resetAt,
      exactReset: true,
      remainingPercent: input.remainingPercent,
      reason: `Kuota model tersisa ${input.remainingPercent}%`,
      recordedAt: now,
    };
    this.modelEntries.set(this.key(input.provider, input.model), entry);
    this.providerEntries.set(input.provider, entry);
    this.flush();
  }

  clear(provider: string, model?: string): void {
    let hadModel = false;
    if (model) {
      hadModel = this.modelEntries.delete(this.key(provider, model));
    } else {
      const prefix = `${provider}::`;
      for (const k of [...this.modelEntries.keys()]) {
        if (k.startsWith(prefix)) { this.modelEntries.delete(k); hadModel = true; }
      }
    }
    const hadProv = this.providerEntries.delete(provider);
    if (hadModel || hadProv) this.flush();
  }

  getProviderLimit(provider: string): RateLimitInfo | undefined {
    const entry = this.providerEntries.get(provider);
    if (entry && entry.resetAt <= this.now()) this.providerEntries.delete(provider);
    return this.toView(entry);
  }

  getModelLimit(provider: string, model: string): RateLimitInfo | undefined {
    const k = this.key(provider, model);
    const entry = this.modelEntries.get(k);
    if (entry && entry.resetAt <= this.now()) this.modelEntries.delete(k);
    if (entry && entry.resetAt > this.now()) return this.toView(entry);
    if (provider === "antigravity") {
      const prov = this.getProviderLimit(provider);
      if (prov?.exactReset) return prov;
    }
    return undefined;
  }
}

export const sharedRateLimitTracker = new ModelRateLimitTracker(() => Date.now(), resolveDefaultStateFile());
