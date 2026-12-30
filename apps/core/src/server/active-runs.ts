import type { OsSuiteOptions } from "./os-mcp-server.js";

/**
 * Counts runs executing now in this installation, any user, without the calling run. Same rule as the restart worker
 * (scripts/lib/active-runs.mjs): running with a live lease. Only a number leaves this function, never other users' data.
 */
export function activeRunCounter(db: OsSuiteOptions["usageDb"]) {
  if (!db) return undefined;
  const live = db.dialect === "sqlite" ? "lease_expires_at_ms > $3" : "lease_expires_at > to_timestamp($3::double precision / 1000)";
  return async (callingRunId: string | undefined) => {
    const { rows } = await db.query(`SELECT count(*) AS n FROM viper_engine.runs
      WHERE app_id = $1 AND status = 'running' AND id <> $2 AND ${live}`, ["viper-pro", callingRunId ?? "", Date.now()]);
    return Number((rows[0] as { n: number | string }).n);
  };
}
