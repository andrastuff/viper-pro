import { randomUUID } from "node:crypto";
import { parseId, scopeFromAuthenticatedIdentity, type TrustedScope } from "viper-engine";
import type { ProPool } from "../runtime/database.js";
import { AgentInboxError, type AgentModel, type PersistentAgentStore } from "./store.js";

export type NotifyChannel = "none" | "telegram" | "email" | "both";

export interface AgentScheduleView {
  readonly id: string;
  readonly agentId: string;
  readonly name: string;
  readonly prompt: string;
  readonly intervalMinutes: number;
  readonly nextRunAt: string;
  readonly lastRunAt: string | null;
  readonly notifyChannel: NotifyChannel;
  readonly notifyTarget: string | null;
  readonly enabled: boolean;
}

export interface CreateScheduleInput {
  readonly name: string;
  readonly prompt: string;
  readonly intervalMinutes: number;
  readonly notifyChannel?: NotifyChannel | undefined;
  readonly notifyTarget?: string | undefined;
  /** ISO time of the first run (e.g. 08:00 local). Later runs stay on this wall-clock grid. */
  readonly startAt?: string | undefined;
}

export interface DeliveryPayload {
  readonly scope: TrustedScope;
  readonly taskId: string;
  readonly scheduleName: string;
  readonly channel: NotifyChannel;
  readonly target: string | null;
  readonly status: string;
  readonly text: string;
}

interface ScheduleRow {
  id: string; agent_id: string; actor_id: string; app_id: string; tenant_key: string;
  name: string; prompt: string; interval_minutes: number; next_run_at: string;
  last_run_at: string | null; last_task_id: string | null; notify_channel: NotifyChannel;
  notify_target: string | null; enabled: number; created_at: string;
}

interface DeliveryRow {
  task_id: string; schedule_name: string; notify_channel: NotifyChannel; notify_target: string | null;
  actor_id: string; app_id: string; tenant_key: string; run_id: string; engine_status: string;
}

const owner = (scope: TrustedScope) => [scope.actorId, scope.appId, scope.tenantId ?? ""];
const stamp = (ms: number) => new Date(ms).toISOString();

/** Next grid slot after `now`, anchored on the previous due time so runs do not drift; missed slots are skipped. */
export function nextAnchored(dueAt: string, intervalMinutes: number, now: number): number {
  const step = Math.max(5, intervalMinutes) * 60_000, due = Date.parse(dueAt);
  if (!Number.isFinite(due) || due > now) return now + step;
  return due + (Math.floor((now - due) / step) + 1) * step;
}
const activeStatuses = "'queued','running','waiting_for_input','waiting_for_approval','waiting_for_agents'";

function toView(row: ScheduleRow): AgentScheduleView {
  return {
    id: row.id,
    agentId: row.agent_id,
    name: row.name,
    prompt: row.prompt,
    intervalMinutes: Number(row.interval_minutes),
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    notifyChannel: row.notify_channel,
    notifyTarget: row.notify_target,
    enabled: Number(row.enabled) === 1,
  };
}

function rowScope(row: { actor_id: string; app_id: string; tenant_key: string }): TrustedScope {
  return scopeFromAuthenticatedIdentity({
    actorId: parseId("actor", row.actor_id),
    appId: parseId("app", row.app_id),
    ...(row.tenant_key ? { tenantId: parseId("tenant", row.tenant_key) } : {}),
  });
}

async function readAnswer(pool: ProPool, scope: TrustedScope, runId: string): Promise<string> {
  const res = await pool.query(
    `SELECT content FROM viper_engine.messages WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3
     AND run_id=$4 AND role='assistant' ORDER BY position DESC LIMIT 1`,
    [...owner(scope), runId],
  );
  const raw = (res.rows[0] as { content: unknown } | undefined)?.content;
  const blocks = typeof raw === "string" ? JSON.parse(raw) as unknown : raw;
  if (!Array.isArray(blocks)) return "";
  return blocks
    .filter(b => b?.type === "text" && typeof b.text === "string")
    .map(b => String(b.text))
    .join("\n")
    .slice(0, 3500);
}

export class ScheduleStore {
  /** Questions already announced (run id + revision): a waiting run is announced once per question, not every tick. */
  private readonly announced = new Set<string>();

  constructor(private readonly pool: ProPool, private readonly now: () => number = Date.now) {}

  async list(scope: TrustedScope, agentId: string): Promise<AgentScheduleView[]> {
    const res = await this.pool.query(
      `SELECT * FROM viper_pro.agent_schedules WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND agent_id=$4
       ORDER BY created_at DESC LIMIT 20`,
      [...owner(scope), agentId],
    );
    return (res.rows as ScheduleRow[]).map(toView);
  }

  async create(scope: TrustedScope, agentId: string, input: CreateScheduleInput): Promise<AgentScheduleView> {
    const exists = await this.pool.query(
      "SELECT 1 FROM viper_pro.persistent_agents WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4",
      [...owner(scope), agentId],
    );
    if (!exists.rows[0]) throw new AgentInboxError(404, "Agent not found.");
    const at = this.now();
    const interval = Math.max(5, Math.min(43_200, Math.round(input.intervalMinutes)));
    const start = input.startAt ? Date.parse(input.startAt) : NaN;
    const nextAt = stamp(Number.isFinite(start) && start > at ? start : at + interval * 60_000);
    const channel = input.notifyChannel ?? "none";
    const target = input.notifyTarget?.trim() || null;
    const id = randomUUID();
    const res = await this.pool.query(
      `INSERT INTO viper_pro.agent_schedules
       (id,agent_id,actor_id,app_id,tenant_key,name,prompt,interval_minutes,next_run_at,notify_channel,notify_target,enabled,created_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,$12) RETURNING *`,
      [id, agentId, ...owner(scope), input.name.trim(), input.prompt.trim(), interval, nextAt, channel, target, stamp(at)],
    );
    return toView(res.rows[0] as ScheduleRow);
  }

  async toggle(scope: TrustedScope, scheduleId: string, enabled: boolean): Promise<AgentScheduleView> {
    const next = enabled ? stamp(this.now() + 60_000) : undefined;
    const res = await this.pool.query(
      next
        ? `UPDATE viper_pro.agent_schedules SET enabled=$5, next_run_at=$6
           WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4 RETURNING *`
        : `UPDATE viper_pro.agent_schedules SET enabled=$5
           WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4 RETURNING *`,
      next ? [...owner(scope), scheduleId, enabled ? 1 : 0, next] : [...owner(scope), scheduleId, enabled ? 1 : 0],
    );
    if (!res.rows[0]) throw new AgentInboxError(404, "Schedule not found.");
    return toView(res.rows[0] as ScheduleRow);
  }

  async remove(scope: TrustedScope, scheduleId: string): Promise<void> {
    const res = await this.pool.query(
      "DELETE FROM viper_pro.agent_schedules WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4",
      [...owner(scope), scheduleId],
    );
    if ((res.rowCount ?? 0) === 0) throw new AgentInboxError(404, "Schedule not found.");
  }

  async enqueueDue(
    inbox: PersistentAgentStore,
    resolveModel: (scope: TrustedScope) => Promise<AgentModel | undefined>,
  ): Promise<number> {
    const nowIso = stamp(this.now());
    const dueRes = await this.pool.query(
      `SELECT s.* FROM viper_pro.agent_schedules s
       LEFT JOIN viper_pro.agent_inbox prev ON prev.id=s.last_task_id
       LEFT JOIN viper_engine.runs r ON r.id=prev.run_id
       WHERE s.enabled=1 AND s.next_run_at <= $1
       AND (s.last_task_id IS NULL OR prev.cancelled_at IS NOT NULL OR r.status NOT IN (${activeStatuses}))
       ORDER BY s.next_run_at ASC LIMIT 4`,
      [nowIso],
    );
    let queued = 0;
    for (const row of dueRes.rows as ScheduleRow[]) {
      const scope = rowScope(row);
      const model = await resolveModel(scope).catch(() => undefined);
      const nextDue = stamp(nextAnchored(row.next_run_at, row.interval_minutes, this.now()));
      if (!model) {
        await this.pool.query("UPDATE viper_pro.agent_schedules SET next_run_at=$2 WHERE id=$1", [row.id, nextDue]);
        continue;
      }
      const reqId = randomUUID();
      const task = await inbox.submit(scope, row.agent_id, { requestId: reqId, prompt: row.prompt }, model);
      await this.pool.query(
        "UPDATE viper_pro.agent_schedules SET last_run_at=$2, last_task_id=$3, next_run_at=$4 WHERE id=$1",
        [row.id, stamp(this.now()), task.id, nextDue],
      );
      if (row.notify_channel !== "none") {
        await this.pool.query(
          `INSERT INTO viper_pro.agent_deliveries (task_id,schedule_name,notify_channel,notify_target)
           VALUES($1,$2,$3,$4)`,
          [task.id, row.name, row.notify_channel, row.notify_target],
        );
      }
      queued += 1;
    }
    return queued;
  }

  async deliverCompleted(notify: (payload: DeliveryPayload) => Promise<void>): Promise<number> {
    const pending = await this.pool.query(
      `SELECT d.task_id, d.schedule_name, d.notify_channel, d.notify_target,
         i.actor_id, i.app_id, i.tenant_key, i.run_id, r.status AS engine_status
       FROM viper_pro.agent_deliveries d
       JOIN viper_pro.agent_inbox i ON i.id=d.task_id
       JOIN viper_engine.runs r ON r.id=i.run_id
       WHERE d.delivered_at IS NULL AND r.status IN ('completed','failed','partial','cancelled')
       LIMIT 5`,
    );
    let sent = 0;
    for (const row of pending.rows as DeliveryRow[]) {
      const scope = rowScope(row);
      const text = await readAnswer(this.pool, scope, row.run_id);
      let errMsg: string | null = null;
      try {
        await notify({
          scope,
          taskId: row.task_id,
          scheduleName: row.schedule_name,
          channel: row.notify_channel,
          target: row.notify_target,
          status: row.engine_status,
          text: text || `Tugas terjadwal "${row.schedule_name}" berakhir dengan status ${row.engine_status}.`,
        });
        sent += 1;
      } catch (err) {
        errMsg = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      }
      await this.pool.query(
        "UPDATE viper_pro.agent_deliveries SET delivered_at=$2, error=$3 WHERE task_id=$1",
        [row.task_id, stamp(this.now()), errMsg],
      );
    }
    return sent + await this.announceWaiting(notify);
  }

  /**
   * A scheduled run that stopped to ask the user (viper_ask_user) would otherwise wait unseen: tell the schedule's
   * channel once per question. The delivery stays open, so the final result is still sent after the user answers in the UI.
   */
  private async announceWaiting(notify: (payload: DeliveryPayload) => Promise<void>): Promise<number> {
    const waiting = await this.pool.query(
      `SELECT d.task_id, d.schedule_name, d.notify_channel, d.notify_target,
         i.actor_id, i.app_id, i.tenant_key, i.run_id, r.status AS engine_status, r.revision
       FROM viper_pro.agent_deliveries d
       JOIN viper_pro.agent_inbox i ON i.id=d.task_id
       JOIN viper_engine.runs r ON r.id=i.run_id
       WHERE d.delivered_at IS NULL AND r.status='waiting_for_input' AND d.notify_channel <> 'none'
       LIMIT 5`,
    );
    let sent = 0;
    for (const row of waiting.rows as (DeliveryRow & { revision: number })[]) {
      const key = `${row.run_id}:${row.revision}`;
      if (this.announced.has(key)) continue;
      this.announced.add(key);
      const scope = rowScope(row);
      const question = await readAnswer(this.pool, scope, row.run_id);
      await notify({ scope, taskId: row.task_id, scheduleName: row.schedule_name, channel: row.notify_channel, target: row.notify_target,
        status: row.engine_status, text: question || `Tugas terjadwal "${row.schedule_name}" menunggu jawaban Anda.` })
        .then(() => { sent += 1; }, () => undefined); // best effort: the question also waits in the UI (sidebar)
    }
    return sent;
  }
}
