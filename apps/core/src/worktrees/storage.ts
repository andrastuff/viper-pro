import fs from "node:fs/promises";
import path from "node:path";
import { workspacePath } from "../tools/os/workspace.js";
export interface WorktreeRecord { version: 1; id: string; branch: string; base: string; createdAt: number; state: "creating" | "ready" | "failed" }
export class WorktreeStorage {
  constructor(readonly root: string) {}
  async directory() { return workspacePath(this.root, ".viper/worktrees"); }
  async target(id: string) {
    // 12 hex = current short IDs (keeps paths under Windows' 260-char limit); 36 = UUIDs of older worktrees.
    if (!/^(?:[a-f0-9]{12}|[a-f0-9-]{36})$/.test(id)) throw new Error("Invalid managed worktree ID");
    const expected = path.join(await this.directory(), id), actual = await workspacePath(this.root, expected);
    if (actual !== expected) throw new Error("Linked worktree paths are not supported"); return actual;
  }
  async file(id: string) { return (await this.target(id)) + ".json"; }
  async load(id: string): Promise<WorktreeRecord> {
    const file = await workspacePath(this.root, await this.file(id));
    if ((await fs.stat(file)).size > 2048) throw new Error("Invalid worktree metadata");
    const record = JSON.parse(await fs.readFile(file, "utf8")) as WorktreeRecord;
    if (record.version !== 1 || record.id !== id || !/^[a-f0-9]{40,64}$/.test(record.base) || !record.branch.startsWith("viper/")
      || !Number.isFinite(record.createdAt) || !["creating", "ready", "failed"].includes(record.state)) throw new Error("Invalid worktree metadata");
    return record;
  }
  async save(record: WorktreeRecord, fresh = false) {
    const file = await this.file(record.id), temporary = file + ".tmp";
    if (fresh) { await fs.writeFile(file, JSON.stringify(record), { flag: "wx", mode: 0o600 }); return; }
    try { await fs.writeFile(temporary, JSON.stringify(record), { flag: "wx", mode: 0o600 }); await fs.rename(temporary, file); }
    finally { await fs.unlink(temporary).catch(() => undefined); }
  }
  async list() {
    const directory = await fs.opendir(await this.directory()).catch(() => undefined), items: WorktreeRecord[] = [];
    if (!directory) return { items, hasMore: false }; let scanned = 0;
    for await (const file of directory) {
      if (++scanned > 400) return { items, hasMore: true };
      if (!file.isFile() || !file.name.endsWith(".json")) continue;
      const record = await this.load(file.name.slice(0, -5)).catch(() => undefined); if (record) items.push(record);
      if (items.length >= 50) return { items, hasMore: true };
    }
    return { items: items.sort((a, b) => b.createdAt - a.createdAt), hasMore: false };
  }
}
