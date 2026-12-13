// Plain-JS ledger readers shared by the 55-hop runner and the read-only DG diagnosis (no TypeScript imports).

/** Provider usage from the ledger: peak input, cache traffic and cost-weighted input (cache read 10%, write 125%). */
export function ledgerUsage(db, runId) {
  const row = db.prepare(`SELECT max(input_tokens) AS peak, sum(input_tokens) AS input, sum(output_tokens) AS output,
      sum(cache_read_tokens) AS cacheRead, sum(cache_write_tokens) AS cacheWrite
    FROM model_calls WHERE run_id = ? AND usage_source = 'provider' AND outcome <> 'pending'`).get(runId);
  const input = row.input ?? 0, read = row.cacheRead ?? 0, write = row.cacheWrite ?? 0;
  const effectiveInput = Math.round(Math.max(0, input - read - write) + read * 0.1 + write * 1.25);
  return { peakInputTokens: row.peak, outputTokens: row.output, cacheReadTokens: row.cacheRead, cacheWriteTokens: row.cacheWrite, effectiveInput };
}

/** The budget the engine actually pinned for the run and its last context report (counts only). */
export function runContext(db, runId) {
  const row = db.prepare("SELECT state FROM runtime_checkpoints WHERE run_id = ?").get(runId);
  if (!row) return { pinnedBudget: null, lastContextReport: null };
  const state = JSON.parse(row.state);
  const report = state.contextCheckpoint?.report ?? null;
  return { pinnedBudget: state.contextBudget ?? null, lastContextReport: report && { ...report,
    coveredMessages: state.contextCheckpoint.coveredMessages, intraTurnEntries: state.contextCheckpoint.intraTurn?.length ?? 0 } };
}
