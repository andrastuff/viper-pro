import { isSqlite, proTransaction, type ProPool, type ProQuery } from "../runtime/database.js";
import { nextCronRun } from "./schedule-clock.js";
import type { ScheduleGate } from "./schedule-gate.js";
import { recurringEnabled, type ScheduleRow } from "./schedule-store.js";
import { buildFollowupRow, insertFollowupRow, lockFollowupOwner, scopeFromRow, stamp } from "./store-helpers.js";

const READY = `s.status='active' AND s.next_run_at <= $1 AND ${recurringEnabled}
  AND NOT EXISTS (SELECT 1 FROM viper_pro.accounts a WHERE a.actor_id=s.actor_id AND a.disabled_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM viper_pro.schedule_runs sr JOIN viper_pro.followups f ON f.id=sr.followup_id
    WHERE sr.schedule_id=s.id AND f.status='pending')
  AND (SELECT count(*) FROM viper_pro.followups f WHERE f.actor_id=s.actor_id AND f.app_id=s.app_id
    AND f.tenant_key=s.tenant_key AND f.status='pending') < $2`;

/** A materialized occurrence is a durable follow-up. Both records and the next due time commit together. */
export async function materializeSchedules(pool: ProPool, now: number, pendingLimit: number, max: number, gate?: ScheduleGate) {
  const due = await pool.query(`SELECT s.* FROM viper_pro.schedules s WHERE ${READY} ORDER BY s.next_run_at,s.id LIMIT $3`,
    [stamp(now), pendingLimit, max]);
  for (const row of due.rows as ScheduleRow[]) {
    const state = gate && row.cron ? await gate.state(row.id) : "none";
    if (state === "closed") { await skipOccurrence(pool, row, now); continue; }
    await materialize(pool, row, now, pendingLimit);
    if (state === "open") await gate?.consume(row.id);
  }
}

/** Gate closed: move on to the next occurrence without creating a run. */
async function skipOccurrence(pool: ProPool, row: ScheduleRow, now: number) {
  if (!row.cron) return;
  await pool.query("UPDATE viper_pro.schedules SET next_run_at=$2 WHERE id=$1 AND status='active' AND next_run_at=$3",
    [row.id, stamp(nextCronRun(row.cron, row.timezone, now)), row.next_run_at]);
}

function materialize(pool: ProPool, row: ScheduleRow, now: number, pendingLimit: number) {
  return proTransaction(pool, async tx => {
    const scope = scopeFromRow(row);
    await lockFollowupOwner(tx, scope, isSqlite(pool) ? "sqlite" : "postgres");
    const checked = await tx.query(`SELECT s.* FROM viper_pro.schedules s WHERE ${READY} AND s.id=$3`, [stamp(now), pendingLimit, row.id]);
    const current = checked.rows[0] as ScheduleRow | undefined;
    if (!current?.next_run_at) return;
    const caller = { conversationId: current.conversation_id, runId: current.source_run_id, effort: current.effort ?? undefined };
    const model = current.provider && current.model ? { provider: current.provider, model: current.model } : undefined;
    const prompt = `${current.prompt}\n\nIf this task is research, cite the sources read and when the data was fetched. Report research failures clearly.`
      + (current.target === "chat" ? "" : "\nWrite the result in the final answer. The scheduler delivers it to the approved target, so do not call a delivery tool.");
    const followup = buildFollowupRow(scope, caller, prompt, Date.parse(current.next_run_at), now, 1, model);
    await insertFollowupRow(tx, { ...followup, token_budget: current.max_tokens_per_run });
    await tx.query("INSERT INTO viper_pro.schedule_runs (schedule_id,due_at,followup_id) VALUES ($1,$2,$3)", [current.id, current.next_run_at, followup.id]);
    const next = current.cron ? stamp(nextCronRun(current.cron, current.timezone, now)) : null;
    await tx.query("UPDATE viper_pro.schedules SET next_run_at=$2 WHERE id=$1", [current.id, next]);
  });
}

// The switch also gates already materialized occurrences, until they actually enter the engine.
export const canDispatchFollowup = `NOT EXISTS (SELECT 1 FROM viper_pro.schedule_runs sr JOIN viper_pro.schedules s ON s.id=sr.schedule_id
  WHERE sr.followup_id=f.id AND (s.status<>'active' OR NOT (${recurringEnabled})))`;

export async function finishOnceSchedule(tx: ProQuery, followupId: string, status: "done" | "cancelled" = "done") {
  await tx.query(`UPDATE viper_pro.schedules SET status=$2 WHERE kind='once' AND status='active' AND id IN
    (SELECT schedule_id FROM viper_pro.schedule_runs WHERE followup_id=$1)`, [followupId, status]);
}

export async function pauseRecurringWithoutConversation(tx: ProQuery, followupId: string) {
  await tx.query(`UPDATE viper_pro.schedules SET status='paused' WHERE kind='recurring' AND status='active' AND id IN
    (SELECT schedule_id FROM viper_pro.schedule_runs WHERE followup_id=$1)`, [followupId]);
}
