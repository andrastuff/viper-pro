import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { workspacePath } from "../tools/os/workspace.js";
import { normalizeOsPath } from "../tools/os/paths.js";
import { DetailedToolError } from "../tools/os/tool-error.js";
import type { PythonWorkspace } from "../python/workspace.js";
import { JOB_MAX_CONCURRENT, JOB_TIMEOUT_DEFAULT_MS, JOB_TIMEOUT_MAX_MS, JOB_WAIT_MAX_MS } from "../config/limits.js";
import { JobStorage } from "./storage.js";
import { RunningJob } from "./process.js";
import { shellSpec, pythonSpec } from "./spec.js";
import { waitFor, tail, progress } from "./readouts.js";
import type { JobMeta, JobStartInput, JobSpec } from "./types.js";
import type { Admission } from "../runtime/resource-gate.js";
import { runNoAgentCheck } from "./no-agent.js";
export type { JobMeta, JobState, JobStartInput } from "./types.js";
export class JobManager {
  private readonly live = new Map<string, RunningJob>(); private readonly store: JobStorage;
  private ready: Promise<void> | undefined; private closed = false; private opening = 0;
  /** `unrestricted`: owner jobs may run in any host folder (relative cwd still starts at the workspace). */
  constructor(private readonly workspace: string, private readonly options: { python?: PythonWorkspace | undefined; requireDocker?: boolean | undefined; admission?: Admission; unrestricted?: boolean } = {}) {
    this.store = new JobStorage(workspace);
  }
  async start(input: JobStartInput) {
    await this.init(); validate(input);
    if (this.closed) throw new Error("Job manager is shutting down");
    if (input.mode === "script") return runScript(input);
    if (this.live.size + this.opening >= JOB_MAX_CONCURRENT) throw new DetailedToolError("Job limit reached", `Concurrent job limit: max ${JOB_MAX_CONCURRENT}. Wait for a job to finish or cancel it.`);
    const release = this.options.admission?.reserve() ?? (() => undefined); this.opening++;
    try { return await this.launch(input, release); } catch (error) { release(); throw error; } finally { this.opening--; }
  }
  private async launch(input: JobStartInput, release: () => void) {
    const defaultCwd = input.kind === "python" ? "projects/" + input.project : ".";
    const cwd = this.options.unrestricted ? normalizeOsPath(input.cwd ?? defaultCwd, this.workspace) : await workspacePath(this.workspace, input.cwd ?? defaultCwd);
    if (!(await fs.stat(cwd)).isDirectory()) throw new Error("Invalid job cwd");
    const id = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15) + "-" + randomUUID().replace(/-/g, "").slice(0, 6);
    const directory = await this.store.directory(id); await fs.mkdir(directory, { recursive: true });
    const spec = input.kind === "python" ? await pythonSpec(input, this.options.python, directory, cwd, this.options.requireDocker) : await shellSpec(input, this.options.requireDocker);
    if (this.closed) throw new Error("Job manager is shutting down");
    const meta = metadata(input, spec, id, this.store.relative(cwd));
    await this.store.save(meta);
    const live = new RunningJob(meta, spec, directory, spec.containerId ? this.workspace : cwd, () => this.store.save(meta), () => { this.live.delete(id); release(); });
    // Native commands inherit the requested cwd; Docker's Python bootstrap sets its container cwd.
    this.live.set(id, live); await this.store.save(meta).catch(() => { meta.error = "Initial process metadata could not be updated; inspect this owned job before retrying"; });
    return { jobId: id, state: meta.state, pid: meta.pid ?? null, kind: meta.kind, summary: meta.summary, timeoutMs: meta.timeoutMs,
      logDir: this.store.relative(directory), next: "Use job_status to wait for progress or job_cancel to stop." };
  }
  async status(id: string, options: { waitMs?: number | undefined; tailBytes?: number | undefined; signal?: AbortSignal | undefined } = {}) {
    await this.init(); const live = this.live.get(id);
    const rawWait = options.waitMs === undefined ? 0 : Math.min(options.waitMs, JOB_WAIT_MAX_MS);
    const waitMs = bounded(rawWait, 0, 0, JOB_WAIT_MAX_MS), size = bounded(options.tailBytes, 4000, 256, 16384);
    if (live && waitMs) await waitFor(live.done, waitMs, options.signal);
    const meta = this.live.get(id)?.meta ?? await this.store.load(id), directory = await this.store.directory(id);
    const stdout = await workspacePath(this.workspace, path.join(directory, "stdout.log"));
    const stderr = await workspacePath(this.workspace, path.join(directory, "stderr.log"));
    const [stdoutTail, stderrTail] = await Promise.all([tail(stdout, size), tail(stderr, Math.min(size, 8192))]);
    return { ...meta, running: meta.state === "running", outcomeUnknown: meta.state === "lost", elapsedMs: (meta.endedAt ?? Date.now()) - meta.startedAt,
      progress: progress(stdoutTail) ?? progress(stderrTail) ?? null, stdoutTail, stderrTail, logDir: this.store.relative(directory) };
  }
  async cancel(id: string) {
    await this.init(); const live = this.live.get(id);
    if (!live) { const meta = await this.store.load(id); return { jobId: id, state: meta.state, note: "Job is not owned by this running process; no PID was terminated." }; }
    const confirmed = await live.cancel(); return { jobId: id, state: live.meta.state, cleanupConfirmed: confirmed, exitCode: live.meta.exitCode ?? null };
  }
  async list(limit = 20) {
    await this.init(); const values = new Map((await this.store.all()).map(meta => [meta.id, meta]));
    for (const [id, live] of this.live) values.set(id, live.meta);
    const jobs = [...values.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, bounded(limit, 20, 1, 100));
    return { running: this.live.size, maxConcurrent: JOB_MAX_CONCURRENT, jobs: jobs.map(summary) };
  }
  async close() {
    this.closed = true; const stopped = await Promise.allSettled([...this.live.values()].map(job => job.cancel()));
    if (stopped.some(value => value.status === "rejected" || value.value === false)) throw new Error("Some job cleanup is unconfirmed");
  }
  private init() { return this.ready ??= this.store.recover(); }
}
function bounded(value: number | undefined, fallback: number, min: number, max: number) {
  const selected = value ?? fallback; if (!Number.isSafeInteger(selected) || selected < min || selected > max) throw new Error("Invalid job limit"); return selected;
}
function validate(input: JobStartInput) {
  if (!["shell", "python"].includes(input.kind)) throw new Error("Invalid job kind");
  bounded(input.timeoutMs, JOB_TIMEOUT_DEFAULT_MS, 1000, JOB_TIMEOUT_MAX_MS);
  if ((input.args?.length ?? 0) > 32 || input.args?.some(value => value.length > 512 || value.includes("\0"))) throw new Error("Invalid job arguments");
}
function summary(meta: JobMeta) {
  return { id: meta.id, kind: meta.kind, label: meta.label, summary: meta.summary, state: meta.state, exitCode: meta.exitCode ?? null,
    startedAt: new Date(meta.startedAt).toISOString(), elapsedMs: (meta.endedAt ?? Date.now()) - meta.startedAt };
}
function metadata(input: JobStartInput, spec: JobSpec, id: string, cwd: string): JobMeta {
  return { id, kind: input.kind, label: input.label?.slice(0, 80) ?? "", summary: spec.summary, cwd,
    state: "running", startedAt: Date.now(), timeoutMs: input.timeoutMs ?? JOB_TIMEOUT_DEFAULT_MS, stdoutBytes: 0, stderrBytes: 0, logTruncated: false,
    ...(spec.project ? { project: spec.project } : {}), ...(spec.file ? { file: spec.file } : {}), ...(spec.containerId ? { containerId: spec.containerId } : {}) };
}

/** Script mode: a 0-token check that only wakes the agent when its trigger condition is met. */
async function runScript(input: JobStartInput) {
  const command = input.command ?? "";
  if (!command) throw new Error("script mode requires a command");
  const r = await runNoAgentCheck({ binary: "/bin/sh", args: ["-c", command], ...(input.cwd ? { cwd: input.cwd } : {}), ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}) });
  return { jobId: "script", state: (r.triggered ? "triggered" : "skipped") as "triggered" | "skipped", triggered: r.triggered,
    stdout: r.stdout, stderr: r.stderr, durationMs: r.durationMs, next: r.triggered ? "Trigger condition met." : "No change." };
}
