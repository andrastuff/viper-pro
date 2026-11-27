import { proTransaction } from "../runtime/database.js";
import type { ProPool } from "../runtime/database.js";
import { bodyRow } from "../runtime/database-rows.js";
import type { TrustedScope } from "viper-engine";
import { z } from "zod";
import { projectId } from "../python/paths.js";
export const progressBody = z.object({
  goal: z.string().min(1).max(1000).describe("Short summary of the task goal (1..1000 chars)."),
  status: z.enum(["planned", "working", "blocked", "done"]).describe("Current task status: 'planned', 'working', 'blocked', or 'done'."),
  completed: z.array(z.string().max(400)).max(20).describe("Completed steps (array of strings, max 20 items, each <= 400 chars)."),
  next: z.array(z.string().max(400)).max(12).describe("Remaining planned steps (array of strings, max 12 items, each <= 400 chars)."),
  blockers: z.array(z.string().max(400)).max(10).describe("Active blockers if any (array of strings, max 10 items, each <= 400 chars)."),
  evidence: z.array(z.string().max(500)).max(12).describe("Verification evidence such as test/check results (array of strings, max 12 items, each <= 500 chars)."),
}).strict();
export class ProgressStore {
  constructor(private readonly pool: ProPool, private readonly workspaceId: string) {}
  async read(project: string, task = "main") {
    const result = await this.pool.query("SELECT * FROM viper_pro.progress WHERE workspace_id=$1 AND project_id=$2 AND task_id=$3", [this.workspaceId, projectId(project), projectId(task)]);
    return result.rows[0] === undefined ? null : bodyRow(result.rows[0]);
  }
  async recent(limit = 5) {
    const result = await this.pool.query("SELECT * FROM viper_pro.progress WHERE workspace_id=$1 ORDER BY updated_at DESC,project_id,task_id LIMIT $2", [this.workspaceId, Math.min(limit, 20)]);
    return result.rows.map(bodyRow);
  }
  async project(project: string) {
    const result = await this.pool.query("SELECT * FROM viper_pro.progress WHERE workspace_id=$1 AND project_id=$2 ORDER BY updated_at DESC,task_id LIMIT 20", [this.workspaceId, projectId(project)]);
    return result.rows.map(bodyRow);
  }
  async save(scope: TrustedScope, project: string, task: string, expectedRevision: number, input: unknown) {
    const body = progressBody.parse(input); projectId(project); projectId(task);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || Buffer.byteLength(JSON.stringify(body)) > 20000) throw new Error("Invalid progress revision/size");
    return proTransaction(this.pool, async tx => {
      const values = [this.workspaceId, project, task, expectedRevision + 1, JSON.stringify(body), scope.actorId];
      const saved = expectedRevision === 0
        ? await tx.query(`INSERT INTO viper_pro.progress(workspace_id,project_id,task_id,revision,body,updated_by) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING *`, values)
        : await tx.query(`UPDATE viper_pro.progress SET revision=$4,body=$5,updated_by=$6,updated_at=$8 WHERE workspace_id=$1 AND project_id=$2 AND task_id=$3 AND revision=$7 RETURNING *`, [...values, expectedRevision, new Date().toISOString()]);
      if (!saved.rowCount) throw new Error("Progress revision conflict; read current progress before updating");
      await tx.query("INSERT INTO viper_pro.progress_changes(workspace_id,project_id,task_id,revision,body,updated_by) VALUES($1,$2,$3,$4,$5,$6)", values);
      return bodyRow(saved.rows[0]);
    });
  }
}
