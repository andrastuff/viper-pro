import type { TrustedScope } from "viper-engine";
import { isSqlite, type ProPool } from "../runtime/database.js";
import type { DreamingActivity } from "./gate.js";

interface ActivityRow { readonly active: number | string | null; readonly latest: number | string | Date | null }

function decodeActivity(row: ActivityRow | undefined, sqlite: boolean): DreamingActivity {
  const latest = row?.latest;
  const stamp = typeof latest === "string" && !sqlite ? Date.parse(latest) : Number(latest);
  return { foregroundActive: Number(row?.active) === 1, lastForegroundAt: latest != null && Number.isFinite(stamp) ? stamp : null };
}

/** Actor-wide on purpose: a foreground run in another workspace still takes priority. */
export async function foregroundActivity(pool: ProPool, scope: TrustedScope, recentAfter: number): Promise<DreamingActivity> {
  const sqlite = isSqlite(pool);
  const updated = sqlite ? "updated_at_ms" : "updated_at";
  const deleted = sqlite ? "deleted_at_ms" : "deleted_at";
  const cutoff = sqlite ? recentAfter : new Date(recentAfter);
  const { rows } = await pool.query(`SELECT
    MAX(CASE WHEN r.status IN ('queued', 'running', 'waiting_for_agents') THEN 1 ELSE 0 END) AS active,
    MAX(r.${updated}) AS latest
    FROM viper_engine.conversations c JOIN viper_engine.runs r ON r.conversation_id = c.id
    WHERE c.actor_id = $1 AND c.app_id = $2 AND c.tenant_key = $3 AND c.${deleted} IS NULL
      AND (r.status IN ('queued', 'running', 'waiting_for_agents') OR r.${updated} >= $4)`,
  [scope.actorId, scope.appId, scope.tenantId ?? "", cutoff]);
  return decodeActivity(rows[0] as ActivityRow | undefined, sqlite);
}

export async function installationActivity(pool: ProPool, appId: string, recentAfter: number): Promise<DreamingActivity> {
  const sqlite = isSqlite(pool);
  const updated = sqlite ? "updated_at_ms" : "updated_at";
  const { rows } = await pool.query(`SELECT
    MAX(CASE WHEN status IN ('queued', 'running', 'waiting_for_agents') THEN 1 ELSE 0 END) AS active,
    MAX(${updated}) AS latest FROM viper_engine.runs
    WHERE app_id = $1 AND (status IN ('queued', 'running', 'waiting_for_agents') OR ${updated} >= $2)`,
  [appId, sqlite ? recentAfter : new Date(recentAfter)]);
  return decodeActivity(rows[0] as ActivityRow | undefined, sqlite);
}
