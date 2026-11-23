import type { WorkspaceStore } from "./store.js";
import { GitWorktrees } from "../worktrees/manager.js";
import { bodyRow } from "../runtime/database-rows.js";
export async function evolutionRoot(store: WorkspaceStore, source: string, workspaceId: string) {
  const result = await store.pool.query("SELECT body,status FROM viper_pro.evolution WHERE workspace_id=$1", [workspaceId]);
  const row = result.rows[0] === undefined ? undefined : bodyRow(result.rows[0]);
  if (!row || !["experimenting", "evaluated", "approved"].includes(String(row.status)) || typeof row.body.worktreeId !== "string") throw new Error("Evolution experiment has not been prepared");
  return (await (await GitWorktrees.at(source)).inspect(row.body.worktreeId)).target;
}
