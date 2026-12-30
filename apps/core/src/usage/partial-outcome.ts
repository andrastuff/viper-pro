import type { TrustedScope } from "viper-engine";
import { isSqlite, type ProQuery } from "../runtime/database.js";

/**
 * Why a run is `partial`, for people. The engine's status stays strict; only the label differs (2026-12-30: 293 of 357 partial
 * runs had a final answer, yet looked the same as runs that were cut off).
 *  - answered: the run ended with an answer, but a tool call failed and nothing proves it was recovered;
 *  - unconfirmed: a call was cut off, so it may or may not have had its effect;
 *  - limit: a budget or time limit stopped the run.
 */
export type PartialKind = "answered" | "unconfirmed" | "limit";

/**
 * The stored reason (`tool_failures`) and the code the engine publishes for it. INVALID_STATE is its public catch-all, but
 * among the reasons for `partial` only tool_failures maps to it, and that one is given only with a final answer.
 */
const KINDS: ReadonlyMap<string, PartialKind> = new Map([
  ["TOOL_FAILURES", "answered"], ["INVALID_STATE", "answered"],
  ["UNKNOWN_OUTCOME", "unconfirmed"], ["OUTCOME_UNKNOWN", "unconfirmed"],
  ["BUDGET_EXCEEDED", "limit"], ["DEADLINE_EXCEEDED", "limit"], ["TOKEN_BUDGET_CLOSING", "limit"],
]);

export function partialKind(reason: string | undefined): PartialKind | undefined {
  const code = reason?.toUpperCase() ?? "";
  return KINDS.get(code) ?? (code.endsWith("_LIMIT") ? "limit" : undefined);
}

/** The kind of a stored partial run, from the reason on its closing event. */
export async function readPartialKind(db: ProQuery, scope: TrustedScope, runId: string): Promise<PartialKind | undefined> {
  const ended = await db.query(`SELECT payload FROM viper_engine.run_events
    WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND run_id = $4 AND type = 'run.partial' ORDER BY sequence DESC LIMIT 1`,
  [scope.actorId, scope.appId, scope.tenantId ?? "", runId]);
  const raw = (ended.rows[0] as { payload?: unknown } | undefined)?.payload; // text in SQLite, already parsed by PostgreSQL
  const reason = (typeof raw === "string" ? JSON.parse(raw) as { reason?: unknown } | null : raw as { reason?: unknown } | undefined)?.reason;
  return partialKind(typeof reason === "string" ? reason : undefined);
}

type Rows = { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }> };
export type PartialCounts = Record<PartialKind, number>;

/** Partial sub-agent runs of this user per profile and kind. A reason without a known kind is left out, never guessed. */
export async function partialByProfile(db: Rows, scope: TrustedScope): Promise<ReadonlyMap<string, PartialCounts>> {
  const reason = isSqlite(db as Parameters<typeof isSqlite>[0]) ? "json_extract(e.payload, '$.reason')" : "e.payload #>> '{reason}'";
  const { rows } = await db.query(`SELECT r.agent_profile AS profile, ${reason} AS reason, count(*) AS runs FROM viper_engine.runs r
    JOIN viper_engine.run_events e ON e.run_id = r.id AND e.type = 'run.partial'
    WHERE r.agent_profile IS NOT NULL AND r.actor_id = $1 AND r.app_id = $2 AND r.tenant_key = $3 AND r.status = 'partial'
    GROUP BY r.agent_profile, ${reason}`, [scope.actorId, scope.appId, scope.tenantId ?? ""]);
  const profiles = new Map<string, PartialCounts>();
  for (const row of rows as { profile: unknown; reason: unknown; runs: unknown }[]) {
    const counts = profiles.get(String(row.profile)) ?? noPartials();
    const kind = partialKind(typeof row.reason === "string" ? row.reason : undefined);
    if (kind) counts[kind] += Number(row.runs);
    profiles.set(String(row.profile), counts);
  }
  return profiles;
}

export const noPartials = (): PartialCounts => ({ answered: 0, unconfirmed: 0, limit: 0 });
