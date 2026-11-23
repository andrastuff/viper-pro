import type { createDatabasePool } from "viper-engine";
type Pool = ReturnType<typeof createDatabasePool>;
import type { TrustedScope } from "viper-engine";
import { z } from "zod";
import { projectId } from "../python/paths.js";
export const progressBody = z.object({ goal: z.string().min(1).max(1000), status: z.enum(["planned", "working", "blocked", "done"]),
  completed: z.array(z.string().max(400)).max(20), next: z.array(z.string().max(400)).max(12),
  blockers: z.array(z.string().max(400)).max(10), evidence: z.array(z.string().max(500)).max(12) }).strict();
export class ProgressStore {
  constructor(private readonly pool: Pool, private readonly workspaceId: string) {}
  async read(project: string, task = "main") {
    const result = await this.pool.query("SELECT * FROM viper_pro.progress WHERE workspace_id=$1 AND project_id=$2 AND task_id=$3", [this.workspaceId, projectId(project), projectId(task)]);
    return result.rows[0] ?? null;
  }
  async recent(limit = 5) {
    const result = await this.pool.query("SELECT * FROM viper_pro.progress WHERE workspace_id=$1 ORDER BY updated_at DESC,project_id,task_id LIMIT $2", [this.workspaceId, Math.min(limit, 20)]);
    return result.rows;
  }
  async project(project: string) {
    const result = await this.pool.query("SELECT * FROM viper_pro.progress WHERE workspace_id=$1 AND project_id=$2 ORDER BY updated_at DESC,task_id LIMIT 20", [this.workspaceId, projectId(project)]);
    return result.rows;
  }
  async save(scope: TrustedScope, project: string, task: string, expectedRevision: number, input: unknown) {
    const body = progressBody.parse(input); projectId(project); projectId(task);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || Buffer.byteLength(JSON.stringify(body)) > 20000) throw new Error("Invalid progress revision/size");
    const tx = await this.pool.connect();
    try {
      await tx.query("BEGIN");
      const values = [this.workspaceId, project, task, expectedRevision + 1, JSON.stringify(body), scope.actorId];
      const saved = expectedRevision === 0
        ? await tx.query(`INSERT INTO viper_pro.progress(workspace_id,project_id,task_id,revision,body,updated_by) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING *`, values)
        : await tx.query(`UPDATE viper_pro.progress SET revision=$4,body=$5,updated_by=$6,updated_at=now() WHERE workspace_id=$1 AND project_id=$2 AND task_id=$3 AND revision=$7 RETURNING *`, [...values, expectedRevision]);
      if (!saved.rowCount) throw new Error("Progress revision conflict; read current progress before updating");
      await tx.query("INSERT INTO viper_pro.progress_changes(workspace_id,project_id,task_id,revision,body,updated_by) VALUES($1,$2,$3,$4,$5,$6)", values);
      await tx.query("COMMIT"); return saved.rows[0];
    } catch (error) { await tx.query("ROLLBACK"); throw error; } finally { tx.release(); }
  }
}
