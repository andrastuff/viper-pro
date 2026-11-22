import { randomUUID } from "node:crypto";
import type { createDatabasePool } from "viper-engine";
type Pool = ReturnType<typeof createDatabasePool>;
import type { TrustedScope } from "viper-engine";
export interface WorkspaceRecord { id: string; actor_id: string; app_id: string; tenant_key: string; kind: "private" | "shared" | "evolution"; label: string; role: "owner" | "editor" | "viewer" }
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const owner = (s: TrustedScope) => [s.actorId, s.appId, s.tenantId ?? ""];
export class WorkspaceStore {
  constructor(readonly pool: Pool) {}
  async personal(scope: TrustedScope) {
    await this.pool.query(`INSERT INTO viper_pro.workspaces(id,actor_id,app_id,tenant_key,kind,label)
      VALUES($1,$2,$3,$4,'private','Personal workspace') ON CONFLICT DO NOTHING`, [randomUUID(), ...owner(scope)]);
    const result = await this.pool.query("SELECT id FROM viper_pro.workspaces WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND kind='private'", owner(scope));
    return this.get(scope, result.rows[0].id);
  }
  async get(scope: TrustedScope, id: string, write = false): Promise<WorkspaceRecord> {
    if (!UUID.test(id)) throw new Error("Invalid workspace ID");
    const result = await this.pool.query(`SELECT w.*, CASE WHEN w.actor_id=$1 THEN 'owner' ELSE m.role END AS role
      FROM viper_pro.workspaces w LEFT JOIN viper_pro.workspace_members m ON m.workspace_id=w.id AND m.actor_id=$1
      WHERE w.app_id=$2 AND w.tenant_key=$3 AND w.id=$4 AND (w.actor_id=$1 OR m.actor_id IS NOT NULL)`, [...owner(scope), id]);
    const record = result.rows[0] as WorkspaceRecord | undefined;
    if (!record || (write && record.role === "viewer")) throw new Error("Workspace access denied"); return record;
  }
  async list(scope: TrustedScope) {
    const result = await this.pool.query(`SELECT w.id,w.label,w.kind,CASE WHEN w.actor_id=$1 THEN 'owner' ELSE m.role END AS role
      FROM viper_pro.workspaces w LEFT JOIN viper_pro.workspace_members m ON m.workspace_id=w.id AND m.actor_id=$1
      WHERE w.app_id=$2 AND w.tenant_key=$3 AND (w.actor_id=$1 OR m.actor_id IS NOT NULL)
      ORDER BY w.created_at DESC,w.id LIMIT 51`, owner(scope));
    return { items: result.rows.slice(0, 50), hasMore: result.rows.length > 50 };
  }
  async create(scope: TrustedScope, label: string, kind: "shared" | "evolution" = "shared") {
    if (!label.trim() || label.length > 120) throw new Error("Invalid workspace label");
    const id = randomUUID(); await this.pool.query(`INSERT INTO viper_pro.workspaces(id,actor_id,app_id,tenant_key,kind,label) VALUES($1,$2,$3,$4,$5,$6)`, [id, ...owner(scope), kind, label]);
    return this.get(scope, id);
  }
  async member(scope: TrustedScope, id: string, actorId: string, role: "viewer" | "editor" | "remove") {
    const workspace = await this.get(scope, id, true);
    if (workspace.role !== "owner" || workspace.kind !== "shared" || actorId === workspace.actor_id) throw new Error("Only the shared workspace owner may manage members");
    if (!actorId || actorId.length > 256) throw new Error("Invalid member identity");
    if (role === "remove") await this.pool.query("DELETE FROM viper_pro.workspace_members WHERE workspace_id=$1 AND actor_id=$2", [id, actorId]);
    else await this.pool.query(`INSERT INTO viper_pro.workspace_members VALUES($1,$2,$3) ON CONFLICT(workspace_id,actor_id) DO UPDATE SET role=EXCLUDED.role`, [id, actorId, role]);
    return { workspaceId: id, actorId, role };
  }
}
