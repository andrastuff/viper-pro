// Diagnostic (temporary, read-only): timeline of the latest screenshot tool calls from viper_engine.run_events.
// Uses the same database config as core; prints event types and timings only (no payload contents, no secrets).
import { parseProDatabaseConfig } from "../src/config/database.ts";
import { openProDatabase } from "../src/runtime/database.ts";

const pool = await openProDatabase(parseProDatabaseConfig(process.env));
try {
  const calls = await pool.query(`SELECT run_id, tool_call_id, occurred_at, payload->'tool'->>'name' AS tool FROM viper_engine.run_events
    WHERE type = 'tool_call.dispatching' OR (type LIKE 'tool_call%' AND payload::text LIKE '%screenshot%')
    ORDER BY occurred_at DESC LIMIT 6`);
  console.log("recent screenshot-ish dispatches:", calls.rows.length);
  const runIds = [...new Set(calls.rows.map(row => row.run_id))].slice(0, 3);
  for (const runId of runIds) {
    const events = await pool.query(`SELECT sequence, type, occurred_at, tool_call_id, payload->'tool'->>'name' AS tool,
      payload->>'status' AS status, payload->>'reason' AS reason, payload->>'outcome' AS outcome, length(payload::text) AS bytes
      FROM viper_engine.run_events WHERE run_id = $1 ORDER BY sequence DESC LIMIT 14`, [runId]);
    console.log(`\n=== run ${String(runId).slice(0, 12)}…`);
    let previous;
    for (const row of events.rows.reverse()) {
      const at = Number(row.occurred_at);
      const delta = previous === undefined ? "" : ` +${((at - previous) / 1000).toFixed(1)}s`;
      previous = at;
      console.log(`${row.sequence} ${new Date(at).toISOString().slice(11, 19)}${delta} ${row.type}${row.tool ? ` [${row.tool}]` : ""}`
        + `${row.status ? ` status=${row.status}` : ""}${row.reason ? ` reason=${row.reason}` : ""}${row.outcome ? ` outcome=${row.outcome}` : ""} (${row.bytes}b)`);
    }
  }
  const leases = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='viper_engine' AND table_name='run_leases'`).catch(() => ({ rows: [] }));
  console.log("\nrun_leases columns:", leases.rows.map(row => row.column_name).join(","));
} finally { await pool.end(); }
