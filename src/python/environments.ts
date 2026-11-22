import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PythonRuntime } from "./runtime.js";
import { readManifest, publishManifest } from "./manifest.js";
import { alreadyInstalled, mergeRequirements, requirements } from "./requirements.js";
import type { EnvironmentManifest } from "./types.js";
import { PYTHON_INSTALL_DEADLINE_MS } from "../config/limits.js";
export class PythonEnvironments {
  private readonly locks = new Set<string>();
  constructor(readonly runtime: PythonRuntime) {}
  async info(project: string) {
    const value = await readManifest(await this.runtime.paths.project(project));
    if (value && (value.project !== project || value.backend !== this.runtime.config.backend)) throw new Error("Environment scope mismatch");
    return value;
  }
  async list(query = "") {
    const items: { project: string; revision: string; pythonVersion: string; packageCount: number; updatedAt: number }[] = [];
    let scanned = 0, skipped = 0, scanTruncated = false;
    const directory = await this.runtime.paths.catalog();
    const stream = await fs.opendir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return undefined; throw error; });
    if (!stream) return { items, hasMore: false, skipped, scanTruncated };
    for await (const entry of stream) {
      if (++scanned > 200) { scanTruncated = true; break; }
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      try {
        const value = await this.info(entry.name);
        if (!matchesEnvironment(value, query)) continue;
        items.push({ project: value.project, revision: value.revision, pythonVersion: value.pythonVersion,
          packageCount: value.resolved.length, updatedAt: value.createdAt });
      } catch { skipped++; }
    }
    items.sort((a, b) => b.updatedAt - a.updatedAt);
    return { items: items.slice(0, 50), hasMore: scanTruncated || items.length > 50, skipped, scanTruncated };
  }
  async prepare(project: string, packages: readonly string[] = [], signal?: AbortSignal) {
    const requested = requirements(packages);
    if (requested.length && this.runtime.config.installPolicy === "disabled") throw new Error("Workspace package installation is disabled by operator policy");
    signal?.throwIfAborted(); await this.runtime.paths.taskDirectory(project);
    if (this.locks.has(project)) throw new Error("Environment preparation is busy; wait before retrying");
    this.locks.add(project);
    try { return await this.prepareLocked(project, requested, signal); } finally { this.locks.delete(project); }
  }
  private async prepareLocked(project: string, incoming: readonly string[], signal?: AbortSignal) {
    const deadline = Date.now() + PYTHON_INSTALL_DEADLINE_MS; const identity = await this.runtime.identity();
    const previous = await this.info(project);
    if (await this.reusable(previous, identity.fingerprint, incoming)) return { ...previous!, reused: true };
    const generation = randomUUID(), directory = await this.runtime.paths.generation(project, generation);
    await fs.mkdir(directory, { recursive: true });
    try {
      await this.runtime.execute(undefined, ["-I", "-m", "venv", await this.runtime.paths.runtimePath(directory)], deadline, signal);
      const python = await this.runtime.paths.python(project, generation);
      const install = mergeRequirements(previous?.resolved ?? [], incoming);
      if (install.length) await this.install(python, install, deadline, signal);
      const frozen = await this.runtime.execute(python, ["-I", "-m", "pip", "--isolated", "--disable-pip-version-check", "freeze"], deadline, signal);
      const resolved = frozen.split(/\r?\n/).filter(Boolean).sort();
      if (resolved.length > 300 || resolved.some(value => !/^[a-zA-Z0-9._-]+==[^\s]+$/.test(value))) throw new Error("Unsupported resolved package lock");
      await fs.writeFile(path.join(directory, "requirements.lock"), resolved.join("\n") + "\n");
      const manifest = await publishManifest(await this.runtime.paths.project(project), { version: 1, project, generation,
        backend: this.runtime.config.backend, identity: identity.fingerprint, pythonVersion: identity.pythonVersion,
        requested: mergeRequirements(previous?.requested ?? [], incoming), resolved, createdAt: Date.now() });
      return { ...manifest, reused: false };
    } catch (error) { await this.removeGeneration(project, generation); throw error; }
  }
  private async reusable(previous: EnvironmentManifest | undefined, identity: string, incoming: readonly string[]) {
    return previous !== undefined && previous.identity === identity && alreadyInstalled(previous.requested, previous.resolved, incoming) && await this.exists(previous);
  }
  private async exists(value: EnvironmentManifest) {
    return fs.access(path.join(await this.runtime.paths.generation(value.project, value.generation), "pyvenv.cfg")).then(() => true, () => false);
  }
  private async install(python: string, values: readonly string[], deadline: number, signal?: AbortSignal) {
    const cache = await this.runtime.paths.runtimePath(".viper/python/pip-cache");
    return this.runtime.execute(python, ["-I", "-m", "pip", "--isolated", "--disable-pip-version-check", "install", "--no-input",
      "--only-binary=:all:", "--progress-bar", "off", "--cache-dir", cache, ...values], deadline, signal, true);
  }
  private async removeGeneration(project: string, generation: string) {
    const directory = await this.runtime.paths.generation(project, generation);
    if (path.basename(directory) !== generation || path.dirname(directory) !== await this.runtime.paths.project(project)) throw new Error("Invalid environment cleanup path");
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
  async require(project: string, revision: string): Promise<EnvironmentManifest> {
    const value = await this.info(project);
    if (!value || value.revision !== revision) throw new Error("Environment revision changed; inspect environment and obtain fresh approval");
    const identity = await this.runtime.identity();
    if (value.identity !== identity.fingerprint) throw new Error("Python runtime changed; prepare the environment again");
    return value;
  }
}
function matchesEnvironment(value: EnvironmentManifest | undefined, query: string): value is EnvironmentManifest {
  return value !== undefined && [value.project, ...value.resolved].join(" ").toLowerCase().includes(query.toLowerCase());
}
