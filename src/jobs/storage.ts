import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { workspacePath } from "../tools/os/workspace.js";
import { JOB_RETAIN } from "../config/limits.js";
import type { JobMeta } from "./types.js";
const ID = /^[0-9]{8}-[0-9]{6}-[a-f0-9]{6}$/;
export class JobStorage {
  private writes = new Map<string, Promise<void>>();
  constructor(readonly workspace: string) {}
  async root() { return workspacePath(this.workspace, ".viper/jobs"); }
  async directory(id: string) {
    if (!ID.test(id)) throw new Error("Unknown job: invalid job ID");
    const root = await this.root(), directory = await workspacePath(this.workspace, path.join(root, id));
    if (path.dirname(directory) !== root) throw new Error("Job directory must not be linked elsewhere");
    return directory;
  }
  async load(id: string): Promise<JobMeta> {
    const file = await workspacePath(this.workspace, path.join(await this.directory(id), "meta.json"));
    if ((await fs.stat(file)).size > 16384) throw new Error("Invalid job metadata size");
    const value = JSON.parse(await fs.readFile(file, "utf8")) as JobMeta;
    if (value.id !== id || !Number.isFinite(value.startedAt) || !["running", "succeeded", "failed", "cancelled", "timed_out", "lost"].includes(value.state)) throw new Error("Invalid job metadata");
    return value;
  }
  save(meta: JobMeta) {
    const previous = this.writes.get(meta.id) ?? Promise.resolve();
    const work = previous.catch(() => undefined).then(() => this.write(meta)); this.writes.set(meta.id, work);
    return work.finally(() => { if (this.writes.get(meta.id) === work) this.writes.delete(meta.id); });
  }
  private async write(meta: JobMeta) {
    const file = path.join(await this.directory(meta.id), "meta.json"), temporary = file + "." + randomUUID() + ".tmp";
    try { await fs.writeFile(temporary, JSON.stringify(meta), { flag: "wx", mode: 0o600 }); await fs.rename(temporary, file); }
    finally { await fs.unlink(temporary).catch(() => undefined); }
  }
  async all() {
    const root = await this.root(); await fs.mkdir(root, { recursive: true }); const result: JobMeta[] = [];
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !ID.test(entry.name)) continue;
      const meta = await this.load(entry.name).catch(() => undefined); if (meta) result.push(meta);
    }
    return result.sort((a, b) => b.startedAt - a.startedAt);
  }
  async recover() {
    const metas = await this.all();
    for (const meta of metas.filter(value => value.state === "running")) {
      Object.assign(meta, { state: "lost", endedAt: Date.now(), error: "Host restarted; process/container termination is unconfirmed. Inspect before retrying." }); await this.save(meta);
    }
    const finished = metas.filter(meta => !["running", "lost"].includes(meta.state));
    for (const old of finished.slice(JOB_RETAIN)) await fs.rm(await this.directory(old.id), { recursive: true, force: true, maxRetries: 3 });
  }
  relative(file: string) { return path.relative(path.resolve(this.workspace), file).replace(/\\/g, "/") || "."; }
}
