import type { TrustedScope } from "viper-engine";
import type { NotificationRouterDeps } from "../channels/notify.js";
import { TelegramApi } from "../channels/telegram/api.js";
import { validateEmailAddress } from "../channels/email/smtp.js";
import { isSqlite, proTransaction, type ProPool } from "../runtime/database.js";
import { formatLocalTime } from "../runtime/os-clock.js";
import { FollowupError } from "./errors.js";
import { recurringEnabled, type CreateScheduleInput, type ScheduleRow } from "./schedule-store.js";
import { lockFollowupOwner, owner, scopeFromRow, stamp } from "./store-helpers.js";

type Destination = { target: "telegram" | "email"; recipient: string };
export interface ScheduleDelivery {
  check(scope: TrustedScope, destination: Destination): Promise<void>;
  send(scope: TrustedScope, destination: Destination, report: string): Promise<void>;
}

export async function checkScheduleDelivery(scope: TrustedScope, input: CreateScheduleInput, delivery?: ScheduleDelivery) {
  const target = input.target ?? "chat";
  if (target === "chat" && input.recipient === undefined) return;
  if (target === "chat" || !input.recipient) throw new FollowupError("invalid", "Specify a recipient only for Telegram or email delivery.");
  if (!delivery) throw new FollowupError("unavailable", "Scheduled channel delivery is unavailable.");
  await delivery.check(scope, { target, recipient: input.recipient });
}

async function checkDestination(deps: NotificationRouterDeps, scope: TrustedScope, destination: Destination) {
  const account = await deps.accounts.byActorId(scope.actorId);
  if (!account) throw new FollowupError("unavailable", "Schedule delivery requires an active Viper account.");
  if (destination.target === "email") {
    try { if (validateEmailAddress(destination.recipient) !== destination.recipient) throw new Error("Expected an email address"); }
    catch { throw new FollowupError("invalid", "Specify the exact destination email address."); }
    if (!(await deps.email.emails.status(account.id)).connected) throw new FollowupError("unavailable", "Connect SMTP in Viper before scheduling email delivery.");
    return { accountId: account.id };
  }
  const conn = await deps.telegram.connections.get(account.id);
  if (!conn?.chat || String(conn.chat.id) !== destination.recipient) throw new FollowupError("unavailable", "Specify the Telegram chat ID paired to this Viper account.");
  if ((await deps.telegram.connections.stateStore(account.id).load()).paused) throw new FollowupError("unavailable", "Telegram delivery is paused for this account.");
  return { accountId: account.id, telegram: { token: conn.botToken, chatId: conn.chat.id } };
}

export function createScheduleDelivery(deps: NotificationRouterDeps): ScheduleDelivery {
  return {
    async check(scope, destination) { await checkDestination(deps, scope, destination); },
    async send(scope, destination, report) {
      const { accountId, telegram } = await checkDestination(deps, scope, destination);
      if (telegram) await new TelegramApi(telegram.token).send(telegram.chatId, report);
      else await deps.email.emails.send(accountId, { to: destination.recipient, subject: "[Viper Pro] Hasil jadwal", body: report });
    },
  };
}

interface PendingDelivery extends Pick<ScheduleRow, "actor_id" | "app_id" | "tenant_key" | "timezone"> {
  followup_id: string; run_id: string; due_at: string; target: Destination["target"]; recipient: string;
  run_status: string;
}

const DELIVERABLE = `s.target IN ('telegram','email') AND s.status IN ('active','done') AND ${recurringEnabled}
  AND NOT EXISTS (SELECT 1 FROM viper_pro.accounts a WHERE a.actor_id=s.actor_id AND a.disabled_at IS NOT NULL)`;

export async function deliverSchedules(pool: ProPool, delivery: ScheduleDelivery, now: () => number) {
  const result = await pool.query(`SELECT sr.followup_id, sr.due_at, s.actor_id, s.app_id, s.tenant_key, s.target, s.recipient, s.timezone,
    f.run_id, COALESCE(r.status,f.status) AS run_status FROM viper_pro.schedule_runs sr
    JOIN viper_pro.schedules s ON s.id=sr.schedule_id JOIN viper_pro.followups f ON f.id=sr.followup_id
    LEFT JOIN viper_engine.runs r ON r.id=f.run_id
    WHERE sr.delivery_started_at IS NULL AND COALESCE(r.status,f.status) IN ('completed','failed','partial','cancelled')
      AND f.status IN ('started','failed') AND ${DELIVERABLE} ORDER BY sr.due_at LIMIT 4`);
  for (const row of result.rows as PendingDelivery[]) await deliverOne(pool, row, delivery, now);
}

async function deliverOne(pool: ProPool, row: PendingDelivery, delivery: ScheduleDelivery, now: () => number) {
  const scope = scopeFromRow(row);
  const report = await reportText(pool, row, scope);
  const claimed = await proTransaction(pool, async tx => {
    await lockFollowupOwner(tx, scope, isSqlite(pool) ? "sqlite" : "postgres");
    return tx.query(`UPDATE viper_pro.schedule_runs SET delivery_started_at=$2 WHERE followup_id=$1 AND delivery_started_at IS NULL
      AND schedule_id IN (SELECT s.id FROM viper_pro.schedules s WHERE ${DELIVERABLE}) RETURNING followup_id`, [row.followup_id, stamp(now())]);
  });
  if (!claimed.rows.length) return;
  let error: string | null = null;
  try { await delivery.send(scope, { target: row.target, recipient: row.recipient }, report); }
  catch (cause) { error = cause instanceof FollowupError ? cause.message : "Pengiriman gagal atau konfirmasi dari penyedia belum diterima."; }
  await pool.query("UPDATE viper_pro.schedule_runs SET delivered_at=$2, delivery_error=$3 WHERE followup_id=$1",
    [row.followup_id, error ? null : stamp(now()), error]);
}

async function reportText(pool: ProPool, row: PendingDelivery, scope: TrustedScope) {
  const time = formatLocalTime(row.due_at, row.timezone);
  const heading = `Viper · ${time} (${row.timezone}) · ${row.run_status}`;
  if (row.run_status !== "completed" && row.run_status !== "partial") return `${heading}\n\nJadwal tidak selesai. Periksa percakapan Viper untuk rincian.`;
  const result = await pool.query(`SELECT content FROM viper_engine.messages WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3
      AND run_id=$4 AND role='assistant' ORDER BY position DESC LIMIT 1`, [...owner(scope), row.run_id]);
  const raw = (result.rows[0] as { content: unknown } | undefined)?.content;
  const blocks: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
  const text = Array.isArray(blocks) ? blocks.filter(b => b?.type === "text" && typeof b.text === "string").map(b => String(b.text)).join("\n").trim() : "";
  return `${heading}\n\n${text.slice(0, 3400) || "Run berakhir tanpa laporan teks. Periksa percakapan Viper untuk rincian."}`;
}
