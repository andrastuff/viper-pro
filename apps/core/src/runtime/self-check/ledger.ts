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
  /** Set once a later run was told about it (shown once; it stays in the ledger for audit). */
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

  constructor(private readonly file?: string) {
    if (!file) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
      if (Array.isArray(parsed)) this.records = parsed.filter(isAnomaly).slice(-MAX_RECORDS);
    } catch { /* missing or unreadable file: start empty */ }
  }

  /** Records an anomaly unless the same run already recorded this key. Returns the stored record, or undefined for a duplicate. */
  record(input: NewAnomaly, now = new Date()): Anomaly | undefined {
    if (this.records.some(item => item.runId === input.runId && item.key === input.key)) return undefined;
    const anomaly: Anomaly = { ...input, id: randomUUID(), at: now.toISOString() };
    this.records = [...this.records, anomaly].slice(-MAX_RECORDS);
    this.persist();
    return anomaly;
  }

  /** Anomalies of this account from OTHER runs that no run was told about yet, newest first; marks them notified. */
  takeUnnotified(scopeKey: string, exceptRunId?: string, limit = 5, now = new Date()): Anomaly[] {
    const pending = this.records.filter(item => item.scopeKey === scopeKey && item.notifiedAt === undefined && item.resolvedAt === undefined
      && item.runId !== exceptRunId)
      .reverse().slice(0, limit);
    if (pending.length === 0) return [];
    for (const item of pending) item.notifiedAt = now.toISOString();
    this.persist();
    return pending;
  }

  list(scopeKey: string): readonly Anomaly[] { return this.records.filter(item => item.scopeKey === scopeKey); }

  /** Marks one anomaly (by id) or all open ones of this account as audited. Returns how many changed. */
  resolve(scopeKey: string, id?: string, by: "viper" | "owner" = "owner", audit?: AnomalyAudit, now = new Date()): number {
    const targets = this.records.filter(item => item.scopeKey === scopeKey && item.resolvedAt === undefined && (id === undefined || item.id === id));
    for (const item of targets) Object.assign(item, { resolvedAt: now.toISOString(), resolvedBy: by, ...(audit ? { audit } : {}) });
    if (targets.length > 0) this.persist();
    return targets.length;
  }

  /** Resolves once pending writes are on disk (tests, shutdown). */
  flush(): Promise<void> { return this.writing; }

  private persist() {
    const file = this.file;
    if (!file) return;
    const body = JSON.stringify(this.records, null, 1);
    this.writing = this.writing.then(async () => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      await fs.promises.writeFile(temporary, body, "utf8");
      await fs.promises.rename(temporary, file);
    }).catch(error => console.error(JSON.stringify({ event: "viper_self_check_write_failed", message: String(error).slice(0, 200) })));
  }
}

function isAnomaly(value: unknown): value is Anomaly {
  const item = value as Partial<Anomaly> | null;
  return Boolean(item && typeof item.id === "string" && typeof item.scopeKey === "string" && typeof item.runId === "string"
    && typeof item.kind === "string" && typeof item.key === "string" && typeof item.summary === "string");
}
