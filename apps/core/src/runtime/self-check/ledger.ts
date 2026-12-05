import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

/**
 * Self-check ledger: anomalies Viper noticed about ITSELF while working (failing tools, token leaks, loops, model errors).
 * Kept per account in .viper/state/anomalies.json so the next run can be told about them and the owner can audit them.
 * Bounded (MAX_RECORDS, oldest dropped) and deduplicated per run + key, so a run in a loop records a kind once.
 */
export type AnomalyKind = "tool_error" | "token_leak" | "loop" | "model_error";
export type AnomalySeverity = "warn" | "critical";

export interface Anomaly {
  readonly id: string;
  readonly scopeKey: string;
  readonly runId: string;
  readonly kind: AnomalyKind;
  readonly key: string;
  readonly severity: AnomalySeverity;
  readonly summary: string;
  readonly at: string;
  /** Release version active when this anomaly was recorded (used to distinguish stale backlog items). */
  readonly appVersion?: string;
  /** Older records only: set when a later run was told about it (prompt notices were removed 2026-11-30). */
  notifiedAt?: string;
  /** Set when it was audited; resolved anomalies are never announced to a run. */
  resolvedAt?: string;
  /** Who audited it: Viper itself (self_check_resolve, after investigating) or the owner (UI button). */
  resolvedBy?: "viper" | "owner";
  /** Viper's audit: what it found, the verdict and a proposed fix (proposals only; changes need the owner's approval). */
  audit?: AnomalyAudit;
}

export type AuditVerdict = "expected" | "viper_bug" | "environment" | "provider" | "user_task";
export interface AnomalyAudit { readonly verdict: AuditVerdict; readonly finding: string; readonly proposedFix?: string }

export type NewAnomaly = Omit<Anomaly, "id" | "at" | "notifiedAt" | "resolvedAt" | "resolvedBy" | "audit">;

export const MAX_RECORDS = 300;

export class AnomalyLedger {
  private records: Anomaly[] = [];
  private writing: Promise<void> = Promise.resolve();
  private syncedRaw = "";

  constructor(private readonly file?: string, readonly appVersion?: string) {
    if (!file) return;
    const disk = readDiskRecords(file);
    if (disk) {
      this.records = disk.records.slice(-MAX_RECORDS);
      this.syncedRaw = disk.raw;
    }
  }

  /** Records an anomaly unless the same run already recorded this key. Returns the stored record, or undefined for a duplicate. */
  record(input: NewAnomaly, now = new Date()): Anomaly | undefined {
    this.syncExternal();
    if (this.records.some(item => item.runId === input.runId && item.key === input.key)) return undefined;
    const version = input.appVersion ?? this.appVersion;
    const anomaly: Anomaly = { ...input, ...(version ? { appVersion: version } : {}), id: randomUUID(), at: now.toISOString() };
    this.records = [...this.records, anomaly].slice(-MAX_RECORDS);
    this.persist();
    return anomaly;
  }

  list(scopeKey: string): readonly Anomaly[] {
    this.syncExternal();
    return this.records.filter(item => item.scopeKey === scopeKey);
  }

  /** Marks one anomaly (by id) or all open ones of this account as audited. Returns how many changed. */
  resolve(scopeKey: string, id?: string, by: "viper" | "owner" = "owner", audit?: AnomalyAudit, now = new Date()): number {
    this.syncExternal();
    const targets = this.records.filter(item => item.scopeKey === scopeKey && item.resolvedAt === undefined && (id === undefined || item.id === id));
    for (const item of targets) Object.assign(item, { resolvedAt: now.toISOString(), resolvedBy: by, ...(audit ? { audit } : {}) });
    if (targets.length > 0) this.persist();
    return targets.length;
  }

  /** Resolves once pending writes are on disk (tests, shutdown). */
  flush(): Promise<void> { return this.writing; }

  private syncExternal(): void {
    if (!this.file) return;
    const disk = readDiskRecords(this.file);
    if (!disk || disk.raw === this.syncedRaw) return;
    this.records = mergeAnomalyLists(this.records, disk.records).slice(-MAX_RECORDS);
    this.syncedRaw = disk.raw;
  }

  private persist() {
    const file = this.file;
    if (!file) return;
    this.writing = this.writing.then(async () => {
      const latestRaw = await fs.promises.readFile(file, "utf8").catch(() => undefined);
      if (latestRaw !== undefined && latestRaw !== this.syncedRaw) {
        const external = parseDiskRecords(latestRaw);
        if (external) {
          this.records = mergeAnomalyLists(this.records, external).slice(-MAX_RECORDS);
          this.syncedRaw = latestRaw;
        }
      }
      const body = JSON.stringify(this.records, null, 1);
      if (body === this.syncedRaw) return;
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      await fs.promises.writeFile(temporary, body, "utf8");
      await fs.promises.rename(temporary, file);
      this.syncedRaw = body;
    }).catch(error => console.error(JSON.stringify({ event: "viper_self_check_write_failed", message: String(error).slice(0, 200) })));
  }
}

function parseDiskRecords(raw: string): Anomaly[] | undefined {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isAnomaly) : undefined;
  } catch { return undefined; }
}

function readDiskRecords(file: string): { readonly raw: string; readonly records: Anomaly[] } | undefined {
  try {
    const raw = fs.readFileSync(file, "utf8");
    const records = parseDiskRecords(raw);
    return records ? { raw, records } : undefined;
  } catch { return undefined; }
}

function mergeAnomalyPair(current: Anomaly, external: Anomaly): Anomaly {
  const pickExternalResolution = Boolean(external.resolvedAt && (!current.resolvedAt || (!current.audit && external.audit)));
  const resolution = pickExternalResolution
    ? { resolvedAt: external.resolvedAt, ...(external.resolvedBy ? { resolvedBy: external.resolvedBy } : {}), ...(external.audit ? { audit: external.audit } : {}) }
    : {};
  const appVersion = current.appVersion ?? external.appVersion;
  return { ...current, ...resolution, ...(appVersion ? { appVersion } : {}) };
}

function mergeAnomalyLists(base: readonly Anomaly[], external: readonly Anomaly[]): Anomaly[] {
  const byKey = new Map<string, Anomaly>();
  for (const item of base) byKey.set(`${item.runId}\0${item.key}`, item);
  for (const item of external) {
    const k = `${item.runId}\0${item.key}`;
    const existing = byKey.get(k);
    byKey.set(k, existing ? mergeAnomalyPair(existing, item) : item);
  }
  return [...byKey.values()].sort((a, b) => a.at.localeCompare(b.at));
}

function isAnomaly(value: unknown): value is Anomaly {
  const item = value as Partial<Anomaly> | null;
  return Boolean(item && typeof item.id === "string" && typeof item.scopeKey === "string" && typeof item.runId === "string"
    && typeof item.kind === "string" && typeof item.key === "string" && typeof item.summary === "string"
    && (item.appVersion === undefined || typeof item.appVersion === "string"));
}
