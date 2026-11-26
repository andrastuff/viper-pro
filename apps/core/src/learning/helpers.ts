import type { TrustedScope } from "viper-engine";
import { isSqlite } from "../runtime/database.js";
import { osServerId } from "../runtime/connection-scope.js";
import type { QueryableDb } from "../runtime/provisioning.js";
import { MIN_RUNS } from "./candidates.js";

function authorDigest(sqlite: boolean) {
  const blocks = sqlite ? "json_each(m.content) AS b" : "jsonb_array_elements(m.content) AS b(value)";
  const timestamp = sqlite ? "created_at_ms" : "created_at";
  return `EXISTS (SELECT 1 FROM viper_engine.tool_calls w
    JOIN viper_engine.messages m ON m.run_id=w.run_id AND m.tool_call_id=w.id AND m.role='tool' AND m.outcome='success'
    CROSS JOIN ${blocks}
    WHERE w.actor_id=c.actor_id AND w.app_id=c.app_id AND w.tenant_key=c.tenant_key AND w.server_id=c.server_id
      AND w.tool_name IN ('os_file_write','os_file_edit') AND w.status='succeeded'
      AND m.${timestamp} <= c.${timestamp} AND b.value ->> 'type'='json'
      AND b.value -> 'data' ->> 'sha256'=a.arguments ->> 'expectedSha256')`;
}

export async function repeatedPythonHelpers(db: QueryableDb, scope: TrustedScope, days: number) {
  const cutoff = isSqlite(db) ? "c.created_at_ms >= $5" : "c.created_at >= to_timestamp($5 / 1000.0)";
  const at = isSqlite(db) ? "c.created_at_ms" : "c.created_at";
  const params = [scope.actorId, scope.appId, scope.tenantId ?? "", osServerId(scope), Date.now() - days * 86_400_000];
  const result = await db.query(`SELECT c.run_id, a.arguments ->> 'project' AS project,
      a.arguments ->> 'file' AS file, a.arguments ->> 'expectedSha256' AS digest,
      a.arguments ->> 'revision' AS env_revision,
      CASE WHEN ${authorDigest(isSqlite(db))} THEN 1 ELSE 0 END AS authored
    FROM viper_engine.tool_calls c
    JOIN viper_engine.runs r ON r.id=c.run_id AND r.status='completed'
    JOIN viper_engine.approvals a ON a.run_id=c.run_id AND a.tool_call_id=c.id AND a.status='consumed'
    WHERE c.actor_id=$1 AND c.app_id=$2 AND c.tenant_key=$3 AND c.server_id=$4 AND ${cutoff}
      AND c.tool_name='python_execute' AND c.status='succeeded'
      AND a.arguments ->> 'file' IS NOT NULL AND a.arguments ->> 'kernelId' IS NULL
    ORDER BY ${at} DESC,c.id LIMIT 300`, params);
  return groupHelpers(result.rows as HelperEvidence[]);
}

interface HelperEvidence {
  run_id: string; project: string; file: string; digest: string; env_revision: string; authored: number;
}
export function groupHelpers(rows: readonly HelperEvidence[]) {
  const groups = new Map<string, { file: string; project: string; sha256: string; environmentRevision: string; runIds: Set<string>; authored: boolean }>();
  for (const row of rows) {
    if (!/\.py$/i.test(row.file) || !/^[a-f0-9]{64}$/.test(row.digest) || !/^[a-f0-9]{64}$/.test(row.env_revision)) continue;
    const key = JSON.stringify([row.project, row.file, row.digest, row.env_revision]);
    const item = groups.get(key) ?? { file: row.file, project: row.project, sha256: row.digest, environmentRevision: row.env_revision,
      runIds: new Set<string>(), authored: false };
    item.runIds.add(row.run_id);
    item.authored ||= row.authored === 1;
    groups.set(key, item);
  }
  return [...groups.values()].filter(item => item.authored && item.runIds.size >= MIN_RUNS)
    .sort((a, b) => b.runIds.size - a.runIds.size).slice(0, 5)
    .map(({ runIds, authored: _authored, ...item }) => ({ ...item, runs: runIds.size, sampleRunIds: [...runIds].slice(0, MIN_RUNS) }));
}
