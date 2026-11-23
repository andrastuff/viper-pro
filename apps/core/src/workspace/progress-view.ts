import fs from "node:fs/promises";
import path from "node:path";
import type { ProgressStore } from "./progress.js";
import { workspacePath } from "../tools/os/workspace.js";
import { writeFileAtomic } from "../tools/os/files/write.js";
import { utf8Prefix } from "../tools/os/files/read.js";
export function progressReader(store: ProgressStore) {
  return {
    async read(project: string, bytes: number) {
      const rows = await store.project(project); const latest = rows[0]; if (!latest) return null;
      const text = rows.map(render).join("\n"); return { source: "database", project, tasks: rows.map(row => ({ task: row.task_id, revision: row.revision })),
        updatedAt: (latest.updated_at instanceof Date ? latest.updated_at : new Date(String(latest.updated_at))).toISOString(),
        truncated: Buffer.byteLength(text) > bytes, text: utf8Prefix(text, bytes) };
    },
    async recent(limit: number) {
      const rows = await store.recent(limit);
      return rows.map(row => ({ project: row.project_id, task: row.task_id, revision: row.revision, source: "database",
        updatedAt: row.updated_at, text: utf8Prefix(render(row), 600) }));
    },
  };
}
export async function mirrorProgress(root: string, record: Record<string, unknown>) {
  const directory = await workspacePath(root, path.join("projects", String(record.project_id), "tasks", String(record.task_id)));
  await fs.mkdir(directory, { recursive: true });
  const file = await workspacePath(root, path.join(directory, "PROGRESS.md"));
  await writeFileAtomic({ path: file, content: render(record), overwrite: true });
  return { file: path.relative(root, file).replace(/\\/g, "/"), revision: record.revision };
}
function render(record: Record<string, unknown>) {
  return `# Project progress: ${record.project_id} / ${record.task_id}\n\nGenerated database view, revision ${record.revision}. Use progress_update to change authoritative state.\n\n${JSON.stringify(record.body, null, 2)}\n`;
}
