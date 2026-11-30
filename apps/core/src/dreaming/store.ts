import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isSqlite, proTransaction, type ProPool, type ProQuery } from "../runtime/database.js";
import { DREAMING_LIMITS, dreamDigestSchema, dreamRunSchema, dreamingSettingsSchema, type DreamDigest, type DreamingSettings } from "./contracts.js";
import type { DreamWindow } from "./window.js";

const leaseMs = 15_000;
const checkpointSchema = z.object({
  scanCursor: z.string().max(512).nullable(),
  modelCalls: z.number().int().min(0).max(DREAMING_LIMITS.modelCalls),
  reservedTokens: z.number().int().nonnegative().max(DREAMING_LIMITS.totalTokens),
}).strict();
export type DreamCheckpoint = z.infer<typeof checkpointSchema>;
export type DreamingPublication = (db: ProQuery) => Promise<readonly string[]>;
export class DreamingSourceChanged extends Error {}
const completed = "status = 'completed', digest = $5, updated_at = $4, lease_token = NULL, lease_until = NULL";

export interface DreamLease {
  readonly id: string;
  readonly ownerKey: string;
  readonly token: string;
  readonly deadlineAt: number;
  readonly checkpoint: DreamCheckpoint | null;
}

interface RunRow {
  readonly id: string;
  readonly mode: string;
  readonly window_key: string;
  readonly settings_revision: number;
  readonly status: string;
  readonly reason: string | null;
  readonly updated_at: string | number;
  readonly checkpoint: string | null;
}

function publicRun(row: RunRow) {
  return dreamRunSchema.parse({
    id: row.id, mode: row.mode, windowKey: row.window_key, revision: row.settings_revision,
    status: row.status, reason: row.reason, updatedAt: new Date(Number(row.updated_at)).toISOString(),
  });
}

const currentSettings = `EXISTS (
  SELECT 1 FROM viper_pro.dreaming_settings s
  WHERE s.owner_key = dreaming_runs.owner_key AND s.enabled = 1 AND s.revision = dreaming_runs.settings_revision
)`;
const ownedLease = `id = $1 AND owner_key = $2 AND lease_token = $3
  AND status = 'running' AND lease_until > $4 AND deadline_at > $4 AND window_ends_at > $4 AND ${currentSettings}`;

/** Scope keys come from authenticated server context, never from a request body. */
export class DreamingStore {
  constructor(private readonly db: ProPool, private readonly now: () => number = Date.now) {}

  async settings(ownerKey: string): Promise<DreamingSettings | null> {
    const { rows } = await this.db.query("SELECT body FROM viper_pro.dreaming_settings WHERE owner_key = $1", [ownerKey]);
    const row = rows[0] as { body: string } | undefined;
    return row ? dreamingSettingsSchema.parse(JSON.parse(row.body)) : null;
  }

  async enabledPersonal(after: string, limit: number): Promise<readonly string[]> {
    const { rows } = await this.db.query(`SELECT owner_key FROM viper_pro.dreaming_settings
      WHERE mode = 'personal' AND enabled = 1 AND owner_key > $1 ORDER BY owner_key LIMIT $2`, [after, limit]);
    return (rows as { owner_key: string }[]).map(row => row.owner_key);
  }

  /** Expected-revision insert/update. A disabled revision-zero default is represented by a missing row. */
  async saveSettings(ownerKey: string, input: DreamingSettings): Promise<DreamingSettings | null> {
    const previous = dreamingSettingsSchema.parse(input);
    const settings = dreamingSettingsSchema.parse({ ...previous, revision: previous.revision + 1 });
    const values = [ownerKey, settings.mode, settings.revision, Number(settings.enabled), JSON.stringify(settings)];
    return proTransaction(this.db, async tx => {
      const result = previous.revision === 0
        ? await tx.query(`INSERT INTO viper_pro.dreaming_settings (owner_key, mode, revision, enabled, body)
            VALUES ($1, $2, $3, $4, $5) ON CONFLICT (owner_key) DO NOTHING RETURNING revision`, values)
        : await tx.query(`UPDATE viper_pro.dreaming_settings SET revision = $3, enabled = $4, body = $5
            WHERE owner_key = $1 AND mode = $2 AND revision = $6 RETURNING revision`, [...values, previous.revision]);
      if (!result.rows.length) return null;
      if (previous.revision > 0) await tx.query(`UPDATE viper_pro.dreaming_runs
        SET status = 'cancelled', reason = $2, updated_at = $3, lease_token = NULL, lease_until = NULL
        WHERE owner_key = $1 AND status = 'running'`, [ownerKey, settings.enabled ? "settings_changed" : "disabled", this.now()]);
      return settings;
    });
  }

  /** Recovery rotates the token and retains the checkpoint. A terminal slot can never be reclaimed. */
  async claim(ownerKey: string, settingsRevision: number, window: DreamWindow): Promise<DreamLease | null> {
    return this.withSettingsLock(ownerKey, tx => this.claimLocked(tx, ownerKey, settingsRevision, window));
  }

  private async claimLocked(tx: ProQuery, ownerKey: string, settingsRevision: number, window: DreamWindow): Promise<DreamLease | null> {
    const now = this.now();
    if (now < window.startsAt || now >= window.endsAt) return null;
    const token = randomUUID();
    const result = await tx.query(`INSERT INTO viper_pro.dreaming_runs
      (id, owner_key, settings_revision, window_key, window_ends_at, status, lease_token, lease_until, updated_at, deadline_at)
      SELECT $1, s.owner_key, s.revision, $4, $5, 'running', $6, $7, $8, $9
      FROM viper_pro.dreaming_settings s WHERE s.owner_key = $2 AND s.revision = $3 AND s.enabled = 1
      ON CONFLICT (owner_key, window_key) DO UPDATE SET
        lease_token = excluded.lease_token, lease_until = excluded.lease_until, updated_at = excluded.updated_at
      WHERE dreaming_runs.status = 'running' AND dreaming_runs.lease_until <= $8
        AND dreaming_runs.window_ends_at > $8 AND dreaming_runs.deadline_at > $8 AND dreaming_runs.settings_revision = $3
      RETURNING id, checkpoint, deadline_at`,
    [randomUUID(), ownerKey, settingsRevision, window.key, window.endsAt, token, now + leaseMs, now,
      Math.min(window.endsAt, now + DREAMING_LIMITS.durationSeconds * 1_000)]);
    const row = result.rows[0] as { id: string; checkpoint: string | null; deadline_at: string | number } | undefined;
    return row ? { id: row.id, ownerKey, token, deadlineAt: Number(row.deadline_at),
      checkpoint: row.checkpoint === null ? null : checkpointSchema.parse(JSON.parse(row.checkpoint)) } : null;
  }

  heartbeat(lease: DreamLease): Promise<boolean> {
    return this.writeLease(lease, "lease_until = $5, updated_at = $4", now => now + leaseMs);
  }

  checkpoint(lease: DreamLease, value: DreamCheckpoint): Promise<boolean> {
    const body = JSON.stringify(checkpointSchema.parse(value));
    return this.writeLease(lease, "checkpoint = $5, updated_at = $4", () => body);
  }

  yield(lease: DreamLease): Promise<boolean> {
    return this.writeLease(lease, "lease_until = $5, updated_at = $4", now => now);
  }

  fail(lease: DreamLease, reason: "internal_error" | "invalid_output" | "budget_exhausted" | "provider_unavailable"): Promise<boolean> {
    return this.writeLease(lease, "status = 'failed', reason = $5, updated_at = $4, lease_token = NULL, lease_until = NULL", () => reason);
  }

  complete(lease: DreamLease, value: DreamDigest, publish?: DreamingPublication): Promise<boolean> {
    const digest = dreamDigestSchema.parse(value);
    if (digest.runId !== lease.id) throw new Error("Digest does not belong to this work slot");
    if (publish) return this.completePublication(lease, digest, publish);
    return this.writeLease(lease, completed, () => JSON.stringify(digest));
  }

  private async completePublication(lease: DreamLease, digest: DreamDigest, publish: DreamingPublication) {
    try {
      return await this.withSettingsLock(lease.ownerKey, async tx => {
        const { rows } = await tx.query(`UPDATE viper_pro.dreaming_runs SET ${completed} WHERE ${ownedLease} RETURNING id`,
          [lease.id, lease.ownerKey, lease.token, this.now(), JSON.stringify(digest)]);
        if (!rows.length) return false;
        const candidateIds = await publish(tx);
        const saved = dreamDigestSchema.parse({ ...digest, candidateIds });
        await tx.query("UPDATE viper_pro.dreaming_runs SET digest = $3 WHERE owner_key = $1 AND id = $2",
          [lease.ownerKey, lease.id, JSON.stringify(saved)]);
        return true;
      }, true);
    } catch (error) {
      if (error instanceof DreamingSourceChanged) return false;
      throw error;
    }
  }

  private writeLease(lease: DreamLease, assignments: string, value: (now: number) => string | number): Promise<boolean> {
    return this.withSettingsLock(lease.ownerKey, async tx => {
      const now = this.now();
      const result = await tx.query(`UPDATE viper_pro.dreaming_runs SET ${assignments} WHERE ${ownedLease} RETURNING id`,
        [lease.id, lease.ownerKey, lease.token, now, value(now)]);
      return result.rows.length > 0;
    });
  }

  /** SQLite acquires its writer lock on the run update. PostgreSQL also locks the settings row. */
  private withSettingsLock<T>(ownerKey: string, work: (db: ProQuery) => Promise<T>, atomic = false): Promise<T> {
    if (isSqlite(this.db)) return atomic ? this.db.transaction(work) : work(this.db);
    return proTransaction(this.db, async tx => {
      await tx.query("SELECT owner_key FROM viper_pro.dreaming_settings WHERE owner_key = $1 FOR UPDATE", [ownerKey]);
      return work(tx);
    });
  }

  async run(ownerKey: string, id: string) {
    const { rows } = await this.db.query(`SELECT r.*, s.mode FROM viper_pro.dreaming_runs r
      JOIN viper_pro.dreaming_settings s ON s.owner_key = r.owner_key WHERE r.owner_key = $1 AND r.id = $2`, [ownerKey, id]);
    return rows[0] ? publicRun(rows[0] as unknown as RunRow) : null;
  }

  async windowTaken(ownerKey: string, windowKey: string): Promise<boolean> {
    const { rows } = await this.db.query(`SELECT status FROM viper_pro.dreaming_runs
      WHERE owner_key = $1 AND window_key = $2`, [ownerKey, windowKey]);
    const row = rows[0] as { status: string } | undefined;
    return Boolean(row && row.status !== "running");
  }

  async runs(ownerKey: string, limit: number, before?: { readonly updatedAt: string; readonly id: string }) {
    const take = Math.min(50, Math.max(1, limit));
    const values = before ? [ownerKey, take + 1, Date.parse(before.updatedAt), before.id] : [ownerKey, take + 1];
    const seek = before ? "AND (r.updated_at < $3 OR (r.updated_at = $3 AND r.id < $4))" : "";
    const { rows } = await this.db.query(`SELECT r.*, s.mode FROM viper_pro.dreaming_runs r
      JOIN viper_pro.dreaming_settings s ON s.owner_key = r.owner_key WHERE r.owner_key = $1 ${seek}
      ORDER BY r.updated_at DESC, r.id DESC LIMIT $2`, values);
    const items = (rows as unknown as RunRow[]).slice(0, take).map(publicRun);
    const last = items.at(-1);
    return { items, next: rows.length > take && last ? { updatedAt: last.updatedAt, id: last.id } : null };
  }

  async digest(ownerKey: string, id: string): Promise<DreamDigest | null> {
    const { rows } = await this.db.query("SELECT digest FROM viper_pro.dreaming_runs WHERE owner_key = $1 AND id = $2", [ownerKey, id]);
    const row = rows[0] as { digest: string | null } | undefined;
    return row?.digest ? dreamDigestSchema.parse(JSON.parse(row.digest)) : null;
  }

  async cancel(ownerKey: string, id: string): Promise<boolean> {
    const result = await this.db.query(`UPDATE viper_pro.dreaming_runs
      SET status = 'cancelled', reason = 'cancelled', updated_at = $3, lease_token = NULL, lease_until = NULL
      WHERE owner_key = $1 AND id = $2 AND status = 'running' RETURNING id`, [ownerKey, id, this.now()]);
    return result.rows.length > 0;
  }

  async expire(ownerKey: string): Promise<void> {
    await this.db.query(`UPDATE viper_pro.dreaming_runs SET status = 'partial',
      reason = CASE WHEN window_ends_at <= $2 THEN 'outside_window' ELSE 'budget_exhausted' END,
      updated_at = $2, lease_token = NULL, lease_until = NULL
      WHERE owner_key = $1 AND status = 'running' AND deadline_at <= $2`, [ownerKey, this.now()]);
  }
}
