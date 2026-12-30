import { createHash, randomUUID } from "node:crypto";
import type { TrustedScope } from "viper-engine";
import { isSqlite, proTransaction, type ProPool, type ProQuery } from "../runtime/database.js";
import { formatLocalTime, hostTimezone } from "../runtime/os-clock.js";
import { nextCronRun, parseOnceRun } from "./schedule-clock.js";
import { FollowupError } from "./errors.js";
import { lockFollowupOwner, owner, stamp } from "./store-helpers.js";

export const SCHEDULE_TOKEN_BUDGETS = [2_500_000, 5_000_000, 10_000_000] as const;
const MAX_SCHEDULES = 10;

export interface CreateScheduleInput {
  kind: "once" | "recurring";
  cron?: string | undefined;
  runAt?: string | undefined;
  timezone?: string | undefined;
  prompt: string;
  conversationId?: string | undefined;
  maxTokensPerRun?: typeof SCHEDULE_TOKEN_BUDGETS[number] | undefined;
  target?: "chat" | "telegram" | "email" | undefined;
  recipient?: string | undefined;
}

export interface ScheduleRow {
  id: string; actor_id: string; app_id: string; tenant_key: string; conversation_id: string; source_run_id: string;
  kind: CreateScheduleInput["kind"]; cron: string | null; run_at: string | null; timezone: string; prompt: string;
  provider: string | null; model: string | null; effort: string | null; max_tokens_per_run: number;
  status: "active" | "paused" | "cancelled" | "done"; next_run_at: string | null; created_at: string; approved_at: string;
  target: NonNullable<CreateScheduleInput["target"]>; recipient: string | null;
  last_due_at?: string | null; last_run_at?: string | null; last_status?: string | null; last_error?: string | null;
  delivered_at?: string | null; delivery_started_at?: string | null; delivery_error?: string | null; last_tokens?: number | string | null;
}

type Source = { conversationId: string; runId: string | undefined; effort: string | undefined; model?: { provider: string; model: string } | undefined };

const owned = "actor_id=$1 AND app_id=$2 AND tenant_key=$3";
export const recurringEnabled = `NOT EXISTS (SELECT 1 FROM viper_pro.schedule_controls control
  WHERE control.actor_id=s.actor_id AND control.app_id=s.app_id AND control.tenant_key=s.tenant_key AND control.enabled=0)`;

export function scheduleView(row: ScheduleRow) {
  return { id: row.id, kind: row.kind, status: row.status, conversationId: row.conversation_id, target: row.target, recipient: row.recipient,
    cron: row.cron, runAt: row.run_at, nextRunAt: row.next_run_at, timezone: row.timezone, prompt: row.prompt,
    nextRunAtLocal: row.next_run_at ? formatLocalTime(row.next_run_at, row.timezone) : null,
    maxTokensPerRun: Number(row.max_tokens_per_run), createdAt: row.created_at, approvedAt: row.approved_at,
    lastRunAt: row.last_run_at ?? null, lastStatus: row.last_status ?? null, lastError: row.last_error ?? null,
    lastTokensUsed: row.last_tokens == null ? null : Number(row.last_tokens), deliveredAt: row.delivered_at ?? null,
    deliveryStartedAt: row.delivery_started_at ?? null, deliveryError: row.delivery_error ?? null };
}

const statusProjection = `s.*, sr.due_at AS last_due_at, f.started_at AS last_run_at,
  COALESCE(r.status,f.status) AS last_status, f.error AS last_error, sr.delivered_at, sr.delivery_started_at, sr.delivery_error,
  (SELECT SUM(COALESCE(m.total_tokens,m.input_tokens + m.output_tokens)) FROM viper_engine.model_calls m WHERE m.run_id=f.run_id) AS last_tokens`;
const statusJoins = `LEFT JOIN viper_pro.schedule_runs sr ON sr.schedule_id=s.id AND sr.due_at=(
  SELECT MAX(latest.due_at) FROM viper_pro.schedule_runs latest WHERE latest.schedule_id=s.id)
  LEFT JOIN viper_pro.followups f ON f.id=sr.followup_id
  LEFT JOIN viper_engine.runs r ON r.id=f.run_id`;

function timing(input: CreateScheduleInput, now: number) {
  const timezone = input.timezone ?? hostTimezone();
  try {
    if (/^[+-]/.test(timezone)) throw new RangeError("Use a named IANA timezone, e.g. Asia/Jakarta.");
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return input.kind === "once" ? onceTiming(input, timezone, now) : recurringTiming(input, timezone, now);
  } catch (error) {
    throw new FollowupError("invalid", error instanceof Error ? error.message : "Invalid scheduling time.");
  }
}

function onceTiming(input: CreateScheduleInput, timezone: string, now: number) {
  if (!input.runAt || input.cron !== undefined) throw new RangeError("Use runAt for once.");
  const instant = parseOnceRun(input.runAt, timezone);
  if (instant <= now) throw new RangeError("runAt must be in the future.");
  return { timezone, cron: null, runAt: stamp(instant), next: stamp(instant) };
}

function recurringTiming(input: CreateScheduleInput, timezone: string, now: number) {
  if (!input.cron || input.runAt !== undefined) throw new RangeError("Use cron for recurring.");
  const cron = input.cron.trim();
  return { timezone, cron, runAt: null, next: stamp(nextCronRun(cron, timezone, now)) };
}

export class ScheduleStore {
  constructor(private readonly pool: ProPool, private readonly now: () => number) {}

  async create(scope: TrustedScope, input: CreateScheduleInput, resolveSource: (tx: ProQuery) => Promise<Source>) {
    const prompt = input.prompt.trim();
    if (!prompt) throw new FollowupError("invalid", "prompt is empty.");
    return this.withOwner(scope, async tx => {
      const caller = await resolveSource(tx);
      if (!caller.runId) throw new FollowupError("unavailable", "Create schedules from an active user conversation.");
      await assertUserRun(tx, caller.runId);
      const key = createHash("sha256").update(JSON.stringify([owner(scope), caller.runId, caller.conversationId,
        input.kind, input.cron?.trim(), input.runAt, input.timezone, prompt, input.maxTokensPerRun, input.target, input.recipient])).digest("hex");
      const existing = await tx.query("SELECT * FROM viper_pro.schedules WHERE request_key=$1", [key]);
      if (existing.rows[0]) return scheduleView(existing.rows[0] as ScheduleRow);
      await assertCapacity(tx, scope);
      return insertSchedule(tx, scope, input, caller, key, prompt, this.now());
    });
  }

  async list(scope: TrustedScope, limit: number, status?: string) {
    const filter = status === undefined ? "" : " AND s.status=$5";
    const result = await this.pool.query(`SELECT ${statusProjection} FROM viper_pro.schedules s ${statusJoins}
      WHERE s.actor_id=$1 AND s.app_id=$2 AND s.tenant_key=$3${filter} ORDER BY s.created_at DESC, s.id LIMIT $4`,
    [...owner(scope), limit, ...(status === undefined ? [] : [status])]);
    return (result.rows as ScheduleRow[]).map(scheduleView);
  }

  /** The chat a follow-up or schedule belongs to. */
  async conversationOf(scope: TrustedScope, id: string): Promise<string | undefined> {
    const mine = "WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4";
    const { rows } = await this.pool.query(`SELECT conversation_id FROM viper_pro.followups ${mine}
      UNION ALL SELECT conversation_id FROM viper_pro.schedules ${mine}`, [...owner(scope), id]);
    return (rows[0] as { conversation_id: string } | undefined)?.conversation_id;
  }

  async change(scope: TrustedScope, id: string, action: "pause" | "resume" | "cancel") {
    return this.withOwner(scope, async tx => {
      const row = await findSchedule(tx, scope, id);
      if (row.status === "cancelled" || row.status === "done") return scheduleView(row);
      if (action === "resume") return resume(tx, row, this.now());
      const status = action === "cancel" ? "cancelled" : "paused";
      await tx.query("UPDATE viper_pro.schedules SET status=$2 WHERE id=$1", [id, status]);
      await tx.query(`UPDATE viper_pro.followups SET status='cancelled' WHERE status='pending' AND id IN
        (SELECT followup_id FROM viper_pro.schedule_runs WHERE schedule_id=$1)`, [id]);
      return scheduleView(await findSchedule(tx, scope, id));
    });
  }

  async setEnabled(scope: TrustedScope, enabled: boolean) {
    return this.withOwner(scope, async tx => {
      await tx.query(`INSERT INTO viper_pro.schedule_controls (actor_id,app_id,tenant_key,enabled) VALUES ($1,$2,$3,$4)
        ON CONFLICT(actor_id,app_id,tenant_key) DO UPDATE SET enabled=excluded.enabled`, [...owner(scope), enabled ? 1 : 0]);
      return { enabled };
    });
  }

  private withOwner<T>(scope: TrustedScope, work: (tx: ProQuery) => Promise<T>) {
    return proTransaction(this.pool, async tx => {
      await lockFollowupOwner(tx, scope, isSqlite(this.pool) ? "sqlite" : "postgres");
      return work(tx);
    });
  }
}

async function assertUserRun(tx: ProQuery, runId: string) {
  const scheduled = await tx.query("SELECT 1 FROM viper_pro.followups WHERE run_id=$1", [runId]);
  if (scheduled.rows.length) throw new FollowupError("chain", "A scheduled run cannot create another persistent schedule.");
}

async function assertCapacity(tx: ProQuery, scope: TrustedScope) {
  const result = await tx.query(`SELECT count(*) AS n FROM viper_pro.schedules WHERE ${owned} AND status IN ('active','paused')`, owner(scope));
  if (Number((result.rows[0] as { n: number | string }).n) >= MAX_SCHEDULES) throw new FollowupError("limit", `At most ${MAX_SCHEDULES} saved schedules are allowed.`);
}

async function findSchedule(tx: ProQuery, scope: TrustedScope, id: string) {
  const result = await tx.query(`SELECT ${statusProjection} FROM viper_pro.schedules s ${statusJoins}
    WHERE s.actor_id=$1 AND s.app_id=$2 AND s.tenant_key=$3 AND s.id=$4`, [...owner(scope), id]);
  const row = result.rows[0] as ScheduleRow | undefined;
  if (!row) throw new FollowupError("not_found", "Schedule not found.");
  return row;
}

async function insertSchedule(tx: ProQuery, scope: TrustedScope, input: CreateScheduleInput, source: Source,
  key: string, prompt: string, now: number) {
  const plan = timing(input, now);
  const result = await tx.query(`INSERT INTO viper_pro.schedules(id,actor_id,app_id,tenant_key,conversation_id,source_run_id,
    kind,cron,run_at,timezone,prompt,provider,model,effort,max_tokens_per_run,status,next_run_at,created_at,approved_at,request_key,target,recipient)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'active',$16,$17,$17,$18,$19,$20) RETURNING *`,
  [randomUUID(), ...owner(scope), source.conversationId, source.runId, input.kind, plan.cron, plan.runAt, plan.timezone,
    prompt, source.model?.provider ?? null, source.model?.model ?? null, source.effort ?? null,
    input.maxTokensPerRun ?? SCHEDULE_TOKEN_BUDGETS[0], plan.next, stamp(now), key, input.target ?? "chat", input.recipient ?? null]);
  return scheduleView(result.rows[0] as ScheduleRow);
}

async function resume(tx: ProQuery, row: ScheduleRow, now: number) {
  if (row.status !== "paused") return scheduleView(row);
  const afterLast = row.last_due_at ? Date.parse(row.last_due_at) + 1 : now;
  const next = row.cron ? nextCronRun(row.cron, row.timezone, Math.max(now, afterLast)) : Math.max(now, afterLast, Date.parse(row.run_at!));
  await tx.query("UPDATE viper_pro.schedules SET status='active', next_run_at=$2 WHERE id=$1", [row.id, stamp(next)]);
  return scheduleView({ ...row, status: "active", next_run_at: stamp(next) });
}
