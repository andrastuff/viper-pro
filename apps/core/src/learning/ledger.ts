import type { TrustedScope } from "viper-engine";
import { isSqlite } from "../runtime/database.js";
import type { QueryableDb } from "../runtime/provisioning.js";
import { osServerId } from "../runtime/connection-scope.js";
import type { LedgerRow } from "./candidates.js";

export const LEDGER_ROW_LIMIT = 5000;

/** Read-only view of the caller's own engine tool-call ledger (both dialects share these columns). */
export async function readLedger(db: QueryableDb, scope: TrustedScope, days: number): Promise<LedgerRow[]> {
  const params = [scope.actorId, scope.appId, scope.tenantId ?? ""];
  const since = Date.now() - days * 24 * 3600 * 1000;
  const sql = isSqlite(db)
    ? `SELECT run_id, tool_name, status, server_id, created_at_ms AS at FROM viper_engine.tool_calls
       WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND created_at_ms >= $4 ORDER BY created_at_ms DESC LIMIT ${LEDGER_ROW_LIMIT}`
    : `SELECT run_id, tool_name, status, server_id, floor(extract(epoch FROM created_at) * 1000)::bigint AS at FROM viper_engine.tool_calls
       WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND created_at >= to_timestamp($4 / 1000.0) ORDER BY created_at DESC LIMIT ${LEDGER_ROW_LIMIT}`;
  const result = await db.query(sql, [...params, since]);
  const own = osServerId({ appId: scope.appId, ...(scope.tenantId ? { tenantId: scope.tenantId } : {}) });
  return result.rows.map(value => {
    const row = value as Record<string, unknown>;
    return { runId: String(row.run_id), tool: String(row.tool_name), status: String(row.status), at: Number(row.at), external: String(row.server_id) !== own };
  });
}

/** Reads recent tool calls across all runs for background closed-loop skill synthesis. */
export async function readRecentLedger(db: QueryableDb, days = 14): Promise<LedgerRow[]> {
  const since = Date.now() - days * 24 * 3600 * 1000;
  const sql = isSqlite(db)
    ? `SELECT run_id, tool_name, status, server_id, created_at_ms AS at FROM viper_engine.tool_calls
       WHERE created_at_ms >= $1 ORDER BY created_at_ms DESC LIMIT ${LEDGER_ROW_LIMIT}`
    : `SELECT run_id, tool_name, status, server_id, floor(extract(epoch FROM created_at) * 1000)::bigint AS at FROM viper_engine.tool_calls
       WHERE created_at >= to_timestamp($1 / 1000.0) ORDER BY created_at DESC LIMIT ${LEDGER_ROW_LIMIT}`;
  const result = await db.query(sql, [since]);
  return result.rows.map(value => {
    const row = value as Record<string, unknown>;
    return { runId: String(row.run_id), tool: String(row.tool_name), status: String(row.status), at: Number(row.at), external: false };
  });
}
