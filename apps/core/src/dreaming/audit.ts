import { createHash } from "node:crypto";
import { isSqlite, type ProPool } from "../runtime/database.js";

const SAMPLE_LIMIT = 1_000;
const WINDOW_MS = 7 * 86_400_000;
const networkCodes = new Set(["transport", "timeout", "rate_limited", "authentication_required", "permission", "connection_unavailable"]);
type Kind = "model" | "provider" | "tool" | "followup" | "restart";
export interface AuditFinding {
  readonly fingerprint: string;
  readonly kind: Kind;
  readonly count: number;
  readonly total: number;
  readonly sufficientSample: boolean;
  readonly evidence: readonly string[];
  readonly recommendation: string;
}
interface AuditRow { readonly id: string; readonly status: string; readonly code?: string | null; readonly restart?: number | string }

function finding(kind: Kind, rows: readonly AuditRow[], predicate: (row: AuditRow) => boolean): AuditFinding {
  const matches = rows.filter(predicate);
  const recommendations: Record<Kind, string> = {
    model: "Review model failure codes and affected runs.",
    provider: "Review provider availability, credentials and network.",
    tool: "Review affected tool calls and their authorized details.",
    followup: "Review failed follow-up status through the owner's interface.",
    restart: "Review restart tool outcomes and supervisor status.",
  };
  return { fingerprint: createHash("sha256").update(`v1:${kind}`).digest("hex"),
    kind, count: matches.length, total: rows.length, sufficientSample: rows.length >= 10,
    evidence: matches.slice(0, 2).map(row => row.id), recommendation: recommendations[kind] };
}

/** Reads only bounded structured status fields. User prompts, tool arguments and provider errors are excluded. */
export async function collectInstallationAudit(db: ProPool, appId: string, now: number, version: string) {
  const sqlite = isSqlite(db);
  const since = now - WINDOW_MS;
  const modelsAt = sqlite ? "started_at_ms" : "started_at";
  const toolsAt = sqlite ? "updated_at_ms" : "updated_at";
  const cutoff = sqlite ? since : new Date(since);
  const until = sqlite ? now : new Date(now);
  const [models, tools, followups] = await Promise.all([
    db.query(`SELECT id, outcome AS status, failure_code AS code FROM viper_engine.model_calls
      WHERE app_id = $1 AND ${modelsAt} >= $2 AND ${modelsAt} <= $3 ORDER BY ${modelsAt} DESC, id LIMIT ${SAMPLE_LIMIT + 1}`, [appId, cutoff, until]),
    db.query(`SELECT id, status, CASE WHEN tool_name = 'self_restart' THEN 1 ELSE 0 END AS restart FROM viper_engine.tool_calls
      WHERE app_id = $1 AND ${toolsAt} >= $2 AND ${toolsAt} <= $3 ORDER BY ${toolsAt} DESC, id LIMIT ${SAMPLE_LIMIT + 1}`, [appId, cutoff, until]),
    db.query(`SELECT id, status FROM viper_pro.followups
      WHERE app_id = $1 AND created_at >= $2 AND created_at <= $3 ORDER BY created_at DESC, id LIMIT ${SAMPLE_LIMIT + 1}`,
    [appId, new Date(since).toISOString(), new Date(now).toISOString()]),
  ]);
  const modelRows = (models.rows as unknown as AuditRow[]).slice(0, SAMPLE_LIMIT);
  const toolRows = (tools.rows as unknown as AuditRow[]).slice(0, SAMPLE_LIMIT);
  const followupRows = (followups.rows as unknown as AuditRow[]).slice(0, SAMPLE_LIMIT);
  return { from: new Date(since).toISOString(), to: new Date(now).toISOString(), version: version.slice(0, 80),
    truncated: [models, tools, followups].some(result => result.rows.length > SAMPLE_LIMIT),
    findings: [
      finding("model", modelRows, row => row.status === "failed" && !networkCodes.has(row.code ?? "")),
      finding("provider", modelRows, row => row.status === "failed" && networkCodes.has(row.code ?? "")),
      finding("tool", toolRows, row => row.status === "failed" || row.status === "unknown"),
      finding("restart", toolRows.filter(row => Number(row.restart) === 1), row => row.status === "failed" || row.status === "unknown"),
      finding("followup", followupRows, row => row.status === "failed"),
    ],
    limitations: "Statuses are aggregate observations. Restart outcomes, root causes, and unpublished diagnostics are not inferred." };
}
