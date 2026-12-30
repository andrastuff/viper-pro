// Keeps a restart from cutting work in progress: waits, right before core is stopped, until no run is active.
//
// Checking when the restart is requested is not enough: the delay and a production build take 30-60 s, and a run can
// start in between (2026-12-30: scheduled 01:11:22, run started 01:11:27, core stopped 01:12:10, run lost).
// Plain Node; reads the engine database directly because core's own API needs a login.
import path from "node:path";
import { databaseDriver, postgresClient } from "./database-config.mjs";
import { ROOT } from "./launch.mjs";

const APP_ID = "viper-pro";
const POLL_MS = 2000;

/**
 * The root core itself resolves a relative VIPER_DB_DIR against (apps/core/src/config/app-root.ts): in production the
 * database lives under VIPER_PRO_WORKSPACE_ROOT, not in the install directory. Resolving against ROOT alone made every
 * wait-idle check fail with "unable to open database file" (2026-12-31: restart scheduled, then skipped after 10 min).
 */
function databaseRoot(env) {
  const workspace = env.VIPER_PRO_WORKSPACE_ROOT?.trim();
  return workspace ? path.resolve(workspace) : path.resolve(ROOT);
}

/** Runs a live worker is executing now. An expired lease means that worker is gone: such a run must not hold a restart. */
export async function countActiveRuns(env) {
  if (databaseDriver(env) === "postgres") {
    const client = postgresClient(env);
    try {
      await client.connect();
      const { rows } = await client.query(`SELECT count(*) AS n FROM viper_engine.runs
        WHERE app_id = $1 AND status = 'running' AND lease_expires_at > clock_timestamp()`, [APP_ID]);
      return Number(rows[0].n);
    } finally { await client.end().catch(() => {}); }
  }
  const { DatabaseSync } = await import("node:sqlite");
  const file = path.join(path.resolve(databaseRoot(env), env.VIPER_DB_DIR?.trim() || ".viper/db"), "engine.db");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return Number(db.prepare("SELECT count(*) AS n FROM runs WHERE app_id = ? AND status = 'running' AND lease_expires_at_ms > ?")
      .get(APP_ID, Date.now()).n);
  } finally { db.close(); }
}

/**
 * "idle" as soon as no run is active, "busy" when that does not happen within `limitSeconds`, "superseded" when a newer
 * restart took over. A failed count is logged and counts as busy: an unreadable database does not prove Viper is idle.
 */
export async function waitUntilIdle({ count, limitSeconds, log, superseded = () => false, now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const deadline = now() + limitSeconds * 1000;
  for (let last; ;) {
    if (superseded()) return "superseded";
    const state = await count().then((active) => active === 0 ? "" : `${active} active run(s)`, (error) => `active runs unknown (${error.message})`);
    if (state === "") return "idle";
    const left = deadline - now();
    if (left <= 0) return "busy";
    if (state !== last) log(`waiting up to ${Math.ceil(left / 1000)}s before stopping core: ${state}`);
    last = state;
    await sleep(Math.min(POLL_MS, left));
  }
}
