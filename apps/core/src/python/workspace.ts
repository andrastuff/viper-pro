import { ScriptNotFoundError } from "../tools/os/tool-error.js";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { workspacePath } from "../tools/os/workspace.js";
import { PythonRuntime } from "./runtime.js";
import { PythonEnvironments } from "./environments.js";
import { PythonKernels } from "./kernels.js";
import type { ExecuteInput } from "./types.js";
import { projectId } from "./paths.js";
import type { ProgressReader } from "./progress-reader.js";
import type { Admission } from "../runtime/resource-gate.js";
const isFile = (file: string) => fs.stat(file).then(stat => stat.isFile(), () => false);

export class PythonWorkspace {
  readonly environments: PythonEnvironments; readonly kernels: PythonKernels;
  private readonly abort = new AbortController(); private readonly pending = new Set<Promise<unknown>>();
  private closing: Promise<void> | undefined;
  constructor(readonly runtime: PythonRuntime, private readonly progressReader?: ProgressReader, admission?: Admission) { this.environments = new PythonEnvironments(runtime); this.kernels = new PythonKernels(runtime, admission); }
  async info(project?: string, query?: string) {
    if (project === undefined) return { ...this.status(), ...await this.location(), ...await this.environments.list(query), recentProgress: await this.recentProgress(5) };
    return { environment: await this.environments.info(project) ?? null, kernels: this.kernels.list(project),
      projectDirectory: "projects/" + project, progress: await this.progress(project, 6000), ...this.status(), ...await this.location(project) };
  }
  /** projects/<id>/PROGRESS.md is the hand-off note that lets "lanjut"/"continue" resume work across turns and restarts. */
  private async progress(project: string, bytes: number) {
    if (this.progressReader) return this.progressReader.read(project, bytes);
    projectId(project);
    const file = await workspacePath(this.runtime.paths.workspace, path.join("projects", project, "PROGRESS.md"));
    const stat = await fs.stat(file).catch(() => undefined); if (!stat?.isFile()) return null;
    const handle = await fs.open(file, "r");
    try {
      const length = Math.min(stat.size, bytes); const buffer = Buffer.alloc(length); await handle.read(buffer, 0, length, 0);
      return { file: `projects/${project}/PROGRESS.md`, updatedAt: new Date(stat.mtimeMs).toISOString(), truncated: stat.size > length,
        text: buffer.toString("utf8").replace(/\uFFFD+$/, "") };
    } finally { await handle.close(); }
  }
  private async recentProgress(limit: number) {
    if (this.progressReader) return this.progressReader.recent(limit);
    const root = path.join(this.runtime.paths.workspace, "projects"); const found: { project: string; mtime: number }[] = []; let scanned = 0;
    const directory = await fs.opendir(await workspacePath(this.runtime.paths.workspace, root)).catch(() => undefined);
    if (!directory) return [];
    for await (const entry of directory) {
      if (++scanned > 500) break;
      if (!entry.isDirectory() || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(entry.name)) continue;
      const note = await this.progress(entry.name, 0).catch(() => null);
      if (note) found.push({ project: entry.name, mtime: Date.parse(note.updatedAt) });
    }
    found.sort((a, b) => b.mtime - a.mtime);
    return Promise.all(found.slice(0, limit).map(async item => ({ project: item.project, ...(await this.progress(item.project, 600))! })));
  }
  prepare(project: string, packages: readonly string[] = [], signal?: AbortSignal) {
    this.enabled();
    return this.track(this.environments.prepare(project, packages, this.signal(signal)).then(async ready => ({ ...ready, ...await this.location(project) })));
  }
  async execute(input: ExecuteInput, signal?: AbortSignal) {
    this.enabled(); signal?.throwIfAborted();
    const environment = await this.environments.require(input.project, input.revision);
    const source = await this.source(input);
    const timeoutMs = Math.min(input.timeoutMs ?? this.runtime.config.timeoutMs, this.runtime.config.timeoutMs);
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error("Invalid Python timeout");
    const params = input.params ?? {};
    if (Buffer.byteLength(JSON.stringify(params)) > 16384) throw new Error("Python parameters exceed size limit");
    // One-shot default: a file run without kernelId closes its kernel afterwards so slots are not exhausted.
    const keepKernel = input.keepKernel ?? !(input.file !== undefined && input.kernelId === undefined);
    const result = await this.track(this.kernels.execute(environment, { ...source, params, timeoutMs, kernelId: input.kernelId, keepKernel }, this.signal(signal)));
    const hint = await this.missingDataHint(result);
    return { ...result, ...(hint ? { hint } : {}), ...await this.location(input.project) };
  }
  close() {
    return this.closing ??= (async () => { this.abort.abort(); await this.kernels.shutdown(); await Promise.allSettled([...this.pending]); })();
  }
  private signal(signal?: AbortSignal) { return signal ? AbortSignal.any([signal, this.abort.signal]) : this.abort.signal; }
  private track<T>(task: Promise<T>) {
    this.pending.add(task); return task.finally(() => this.pending.delete(task));
  }
  private enabled() {
    if (this.abort.signal.aborted) throw new Error("Workspace Python runtime is shutting down");
    if (!this.runtime.config.enabled) throw new Error("Workspace Python runtime is disabled by operator policy");
  }
  private status() {
    const config = this.runtime.config;
    return { enabled: config.enabled, backend: config.backend, installPolicy: config.installPolicy,
      limits: { maxKernels: config.maxKernels, idleMs: config.idleMs, timeoutMs: config.timeoutMs,
        outputBytes: config.maxOutputBytes, memoryMb: config.memoryMb },
      executionNetwork: config.backend === "docker" ? "none" : "host", nativeIsNotOsIsolated: config.backend === "native" };
  }
  /** Where relative paths in Python code resolve (PLAN 12.7): kernels chdir into projects/<id>, never the workspace root. */
  private async location(project?: string) {
    const paths = this.runtime.paths; const native = this.runtime.config.backend === "native";
    return { workspaceRoot: paths.workspace, cwd: project ? await paths.runtimePath(await paths.taskDirectory(project)) : null,
      pathHint: (native ? "" : "Container: only the workspace is mounted, at /workspace. ")
        + "Kernel cwd is projects/<project>; relative paths inside the code resolve there. The file parameter resolves from the workspace root: projects/<project>/script.py. Use absolute paths for files outside it." };
  }
  /** `file` resolves from the workspace root, relative paths in the code from projects/<project>: agents mix the two up. */
  private async scriptHint(input: ExecuteInput) {
    const inProject = path.posix.join("projects", input.project, input.file!.replace(/\\/g, "/"));
    const candidate = path.isAbsolute(input.file!) ? undefined : await workspacePath(this.runtime.paths.workspace, inProject).catch(() => undefined);
    const base = `${input.file} does not exist; file resolves from the workspace root.`;
    return candidate !== undefined && await isFile(candidate) ? `${base} It exists at ${inProject}: retry with that path.` : base;
  }
  /** The code opened a relative path that exists below the workspace root, not below the kernel cwd. */
  private async missingDataHint(result: { readonly ok?: boolean; readonly stderr?: string }) {
    if (result.ok !== false) return undefined;
    const missing = /FileNotFoundError: \[Errno 2\][^\n]*: '([^'\n]+)'\s*$/.exec(result.stderr ?? "")?.[1];
    if (missing === undefined || path.isAbsolute(missing)) return undefined;
    const file = await workspacePath(this.runtime.paths.workspace, missing).catch(() => undefined);
    if (file === undefined || !await fs.stat(file).then(() => true, () => false)) return undefined;
    return `Relative paths in the code resolve from cwd, not the workspace root. The file is at ${await this.runtime.paths.runtimePath(file)}: use that absolute path.`;
  }
  private async source(input: ExecuteInput) {
    if ((input.code === undefined) === (input.file === undefined)) throw new Error("Provide exactly one of code or file");
    if (input.code !== undefined) {
      if (!input.code.trim() || Buffer.byteLength(input.code) > 8192) throw new Error("Inline code exceeds limit; write a workspace script instead");
      return { code: input.code, filename: "<viper>" };
    }
    const file = await workspacePath(this.runtime.paths.workspace, input.file!);
    if (!await isFile(file)) throw new ScriptNotFoundError(await this.scriptHint(input));
    if (path.extname(file) !== ".py" || (await fs.stat(file)).size > 262144) throw new Error("Invalid workspace Python script");
    const bytes = await fs.readFile(file);
    if (!input.expectedSha256 || createHash("sha256").update(bytes).digest("hex") !== input.expectedSha256) throw new Error("File changed; read it and approve the current script hash");
    return { code: bytes.toString("utf8").replace(/^\uFEFF/, ""), filename: await this.runtime.paths.runtimePath(file) };
  }
}
