import { randomUUID } from "node:crypto";
import type { TrustedScope } from "viper-engine";
import type { WorkspaceStore } from "../workspace/store.js";
import { isSqlite, proTransaction } from "../runtime/database.js";
import type { ProPool } from "../runtime/database.js";
import { bodyRow } from "../runtime/database-rows.js";
export interface EvolutionRecord { id: string; workspace_id: string; actor_id: string; app_id: string; tenant_key: string; revision: number; status: string; body: Record<string, unknown> }
export class EvolutionStore {
  constructor(private readonly pool: ProPool, private readonly workspaces: WorkspaceStore) {}
  async create(scope: TrustedScope, goal: string, acceptance: readonly string[], provenance?: Record<string, unknown>) {
    const workspace = await this.workspaces.create(scope, goal.slice(0, 120), "evolution"), id = randomUUID();
    await this.pool.query(`INSERT INTO viper_pro.evolution(id,workspace_id,actor_id,app_id,tenant_key,revision,status,body)
      VALUES($1,$2,$3,$4,$5,1,'proposed',$6)`, [id, workspace.id, scope.actorId, scope.appId, scope.tenantId ?? "", JSON.stringify({ goal, acceptance, ...(provenance ? { provenance } : {}) })]);
    return this.get(scope, id);
  }
  async openAuditProposals(scope: TrustedScope) {
    const kind = isSqlite(this.pool) ? "json_extract(body,'$.provenance.type')" : "body->'provenance'->>'type'";
    const result = await this.pool.query(`SELECT body FROM viper_pro.evolution WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3
      AND status IN ('proposed','experimenting','evaluated') AND ${kind} = 'dreaming_audit' ORDER BY updated_at DESC LIMIT 6`, [scope.actorId, scope.appId, scope.tenantId ?? ""]);
    return result.rows.map(row => bodyRow(row).body as Record<string, unknown>);
  }
  async get(scope: TrustedScope, id: string): Promise<EvolutionRecord> {
    const result = await this.pool.query("SELECT * FROM viper_pro.evolution WHERE id=$1 AND actor_id=$2 AND app_id=$3 AND tenant_key=$4", [id, scope.actorId, scope.appId, scope.tenantId ?? ""]);
    if (!result.rowCount) throw new Error("Evolution proposal access denied");
    return bodyRow(result.rows[0]) as unknown as EvolutionRecord;
  }
  async list(scope: TrustedScope) {
    const goal = isSqlite(this.pool) ? "json_extract(body,'$.goal')" : "body->>'goal'";
    const result = await this.pool.query(`SELECT id,workspace_id,revision,status,${goal} AS goal,updated_at FROM viper_pro.evolution WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 ORDER BY updated_at DESC LIMIT 51`, [scope.actorId, scope.appId, scope.tenantId ?? ""]);
    return { items: result.rows.slice(0, 50), hasMore: result.rows.length > 50 };
  }
  async save(scope: TrustedScope, record: EvolutionRecord, status: string, body: Record<string, unknown>) {
    return proTransaction(this.pool, async tx => {
      const result = await tx.query(`UPDATE viper_pro.evolution SET revision=revision+1,status=$5,body=$6,updated_at=$8
        WHERE id=$1 AND actor_id=$2 AND app_id=$3 AND tenant_key=$4 AND revision=$7 RETURNING *`, [record.id, scope.actorId, scope.appId, scope.tenantId ?? "", status, JSON.stringify(body), record.revision, new Date().toISOString()]);
      if (!result.rowCount) throw new Error("Evolution revision conflict");
      await tx.query("INSERT INTO viper_pro.evolution_changes(id,revision,status,body,actor_id) VALUES($1,$2,$3,$4,$5)", [record.id, record.revision + 1, status, JSON.stringify(body), scope.actorId]);
      return bodyRow(result.rows[0]) as unknown as EvolutionRecord;
    });
  }
}
