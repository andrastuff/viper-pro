import type { TrustedScope } from "viper-engine";
import { isSqlite } from "../runtime/database.js";

/** Only query() is used; the dialect tag (SQLite pools have one) picks the time column. */
interface Queryable { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }>; readonly dialect?: string }

export interface ModelUsageRow {
  readonly provider: string;
  readonly model: string;
  readonly calls: number;
  readonly failed: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  /** Share of input tokens served from the prompt cache (cheaper, and lighter on a Claude Pro quota); null without input. */
  readonly cacheHitRatio: number | null;
}

const DAY_MS = 86_400_000;
const num = (value: unknown) => { const parsed = Number(value ?? 0); return Number.isFinite(parsed) ? parsed : 0; };

/**
 * Model calls and tokens per model for the caller's own runs over the last `days` days, read from the engine's ledger
 * (viper_engine.model_calls records provider usage for every call, including cache reads and writes). The question
 * "does this use too many tokens?" gets numbers instead of guesses. Works on SQLite and PostgreSQL.
 */
export async function usageSummary(db: Queryable, scope: TrustedScope, input: { days?: number; now?: number } = {}) {
  const requested = Number.isFinite(input.days) ? Math.round(input.days as number) : 7;
  const days = Math.min(90, Math.max(1, requested));
  const since = (input.now ?? Date.now()) - days * DAY_MS;
  // The engine stores call times as epoch ms on SQLite and as timestamptz on PostgreSQL.
  const cutoff = isSqlite(db as Parameters<typeof isSqlite>[0]) ? "started_at_ms >= $4" : "started_at >= to_timestamp($4 / 1000.0)";
  const result = await db.query(`SELECT provider, model, count(*) AS calls,
      sum(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) AS failed,
      sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
      sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens
    FROM viper_engine.model_calls
    WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND ${cutoff}
    GROUP BY provider, model ORDER BY sum(input_tokens) DESC`, [scope.actorId, scope.appId, scope.tenantId ?? "", since]);
  const models: ModelUsageRow[] = result.rows.map((value) => {
    const row = value as Record<string, unknown>;
    const inputTokens = num(row.input_tokens);
    const cacheReadTokens = num(row.cache_read_tokens);
    return { provider: String(row.provider), model: String(row.model), calls: num(row.calls), failed: num(row.failed),
      inputTokens, outputTokens: num(row.output_tokens), cacheReadTokens, cacheWriteTokens: num(row.cache_write_tokens),
      cacheHitRatio: inputTokens > 0 ? Math.round((cacheReadTokens / inputTokens) * 1000) / 1000 : null };
  });
  const total = models.reduce((sum, row) => ({ calls: sum.calls + row.calls, failed: sum.failed + row.failed,
    inputTokens: sum.inputTokens + row.inputTokens, outputTokens: sum.outputTokens + row.outputTokens,
    cacheReadTokens: sum.cacheReadTokens + row.cacheReadTokens }), { calls: 0, failed: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 });
  return { days, since: new Date(since).toISOString(), models, total };
}
