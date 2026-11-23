import { randomUUID } from "node:crypto";
import { KernelProcess, type KernelReply } from "./kernel-process.js";
import { PythonRuntime } from "./runtime.js";
import type { EnvironmentManifest } from "./types.js";
import { PythonOperationError } from "./errors.js";
import { DetailedToolError } from "../tools/os/tool-error.js";
import type { Admission } from "../runtime/resource-gate.js";
interface Session { id: string; project: string; revision: string; process: KernelProcess; lastUsed: number; busy: boolean; memoryLimitEnforced: boolean; cleanupUnconfirmed?: boolean;
  closing?: Promise<{ closed: boolean; alreadyClosed: boolean }>; release?: () => void }
export interface KernelExecuteInput { kernelId?: string | undefined; code: string; filename: string; params: Record<string, unknown>; timeoutMs: number;
  /** false = close the kernel after this call (one-shot), freeing its slot. */ keepKernel?: boolean | undefined }
interface Evicted { id: string; project: string; idleMs: number }
const byLastUsed = (a: Session, b: Session) => a.lastUsed - b.lastUsed;
export class PythonKernels {
  private readonly sessions = new Map<string, Session>(); private opening = 0; private closed = false;
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(private readonly runtime: PythonRuntime, private readonly admission?: Admission) {
    this.timer = setInterval(() => { void this.expire(); }, Math.min(10000, runtime.config.idleMs)); this.timer.unref();
  }
  list(project: string) { return [...this.sessions.values()].filter(value => value.project === project).map(sessionStatus); }
  async execute(environment: EnvironmentManifest, input: KernelExecuteInput, signal?: AbortSignal) {
    signal?.throwIfAborted(); let evicted: Evicted | undefined;
    const session = input.kernelId ? this.get(input.kernelId, environment) : await this.open(environment, value => { evicted = value; });
    if (session.busy) throw new DetailedToolError("Python kernel is busy", `Kernel ${session.id} is still executing a previous request; wait or omit kernelId to use a new kernel.`);
    session.busy = true; let timeout: ReturnType<typeof setTimeout> | undefined; let timedOut = false;
    const stop = () => { void this.close(session.id).catch(() => undefined); };
    signal?.addEventListener("abort", stop, { once: true });
    try {
      signal?.throwIfAborted(); timeout = setTimeout(() => { timedOut = true; stop(); }, input.timeoutMs);
      const result = await session.process.execute({ id: randomUUID(), code: input.code, filename: input.filename, params: input.params });
      const keep = keepSession(input.keepKernel);
      if (!keep) await this.close(session.id);
      return executionResult(result, session, keep, input.kernelId, evicted, this.runtime.config.backend);
    } catch (error) {
      await this.close(session.id);
      throw stoppedError(error, timedOut, signal);
    }
    finally { clearTimeout(timeout); signal?.removeEventListener("abort", stop); session.busy = false; session.lastUsed = Date.now(); }
  }
  async close(id: string) {
    const session = this.sessions.get(id); if (!session) return { closed: true, alreadyClosed: true };
    return session.closing ??= session.process.close().then(() => {
      this.sessions.delete(id); session.release?.(); return { closed: true, alreadyClosed: false };
    }).catch(error => { session.cleanupUnconfirmed = true; delete session.closing; throw error; });
  }
  async shutdown() {
    this.closed = true; clearInterval(this.timer);
    const results = await Promise.allSettled([...this.sessions.keys()].map(id => this.close(id)));
    if (results.some(value => value.status === "rejected")) throw new Error("Some Python kernels could not be cleaned up");
  }
  /** Distinct failures: a lost kernel is NOT an environment change (the old combined message misled recovery). */
  private get(id: string, environment: EnvironmentManifest) {
    const session = this.sessions.get(id);
    if (session?.cleanupUnconfirmed) throw new PythonOperationError("KERNEL_CLEANUP_UNCONFIRMED", "Kernel cleanup is unconfirmed; close this kernel before opening or reusing its slot.");
    if (!session || session.closing) throw new DetailedToolError("Python kernel not found", `Kernel ${id} no longer exists (idle expiry after `
      + `${Math.round(this.runtime.config.idleMs / 60000)} min, timeout, crash, one-shot close, explicit close or host restart). Variables are lost; `
      + `the environment revision ${environment.revision.slice(0, 12)} is still current. Retry WITHOUT kernelId and reload state from workspace files.`);
    if (session.project !== environment.project) throw new DetailedToolError("Python kernel not found for this project",
      `Kernel ${id} belongs to project ${session.project}, not ${environment.project}. Omit kernelId or use a kernel of this project.`);
    if (session.revision !== environment.revision) throw new DetailedToolError("Environment revision changed for this kernel",
      `Kernel ${id} was opened on revision ${session.revision.slice(0, 12)}; the current revision is ${environment.revision.slice(0, 12)}. Retry without kernelId to open a kernel on the current revision.`);
    return session;
  }
  private async open(environment: EnvironmentManifest, onEvict: (value: Evicted) => void) {
    if (this.closed) throw new Error("Python runtime is shutting down");
    await this.expire();
    const max = this.runtime.config.maxKernels;
    await this.evict(environment, onEvict);
    if (this.sessions.size + this.opening >= max) throw new DetailedToolError("Python kernel limit reached", `All ${max} kernel slot(s) are busy: `
      + [...this.sessions.values()].map(s => `${s.id} (project ${s.project}, ${s.busy ? "busy" : "closing"})`).join("; ")
      + ". Wait for one to finish, or run long work with job_start instead of python_execute.");
    return this.start(environment);
  }
  private async evict(environment: EnvironmentManifest, onEvict: (value: Evicted) => void) {
    const max = this.runtime.config.maxKernels;
    if (this.sessions.size + this.opening >= max) {
      // Prefer evicting an idle kernel of the SAME project; another project's state is lost only as a last resort, and is reported.
      const idle = [...this.sessions.values()].filter(s => !s.busy && !s.closing);
      const victim = idle.filter(s => s.project === environment.project).sort(byLastUsed)[0] ?? idle.sort(byLastUsed)[0];
      if (victim) { await this.close(victim.id); onEvict({ id: victim.id, project: victim.project, idleMs: Date.now() - victim.lastUsed }); }
    }
  }
  private async start(environment: EnvironmentManifest) {
    const release = this.admission?.reserve() ?? (() => undefined); this.opening++;
    const process = new KernelProcess(this.runtime);
    try {
      const reply = await process.start(await this.runtime.paths.python(environment.project, environment.generation), environment.project);
      if (this.closed) throw new Error("Python runtime is shutting down");
      const session: Session = { id: randomUUID(), project: environment.project, revision: environment.revision, process,
        lastUsed: Date.now(), busy: false, release, memoryLimitEnforced: reply.memoryLimitEnforced === true || this.runtime.config.backend === "docker" };
      this.sessions.set(session.id, session); return session;
    } catch (error) {
      try { await process.close(); }
      catch (cleanup) {
        const id = randomUUID();
        this.sessions.set(id, { id, project: environment.project, revision: environment.revision, process,
          lastUsed: Date.now(), busy: false, release, memoryLimitEnforced: false, cleanupUnconfirmed: true });
        throw cleanup;
      }
      release(); throw error;
    } finally { this.opening--; }
  }
  private async expire() {
    await Promise.allSettled([...this.sessions.values()].filter(value => !value.busy && Date.now() - value.lastUsed >= this.runtime.config.idleMs).map(value => this.close(value.id)));
  }
}
function stoppedError(error: unknown, timedOut: boolean, signal?: AbortSignal) {
  if (timedOut || signal?.aborted) return new PythonOperationError(timedOut ? "PYTHON_TIMEOUT" : "PYTHON_CANCELLED",
    "Kernel stopped; memory state is lost. Files may have changed; inspect before retrying. For work longer than a few minutes use job_start.");
  return error;
}
function keepSession(value: boolean | undefined) { return value !== false; }
function sessionStatus(session: Session) {
  const { id, revision, lastUsed, busy, memoryLimitEnforced } = session;
  return { id, revision, lastUsed, busy, memoryLimitEnforced, state: session.cleanupUnconfirmed ? "cleanup_unconfirmed" : session.closing ? "closing" : "alive" };
}
function executionResult(result: KernelReply, session: Session, keep: boolean, suppliedId: string | undefined, evicted: Evicted | undefined, backend: "native" | "docker") {
  return { ...result, kernelId: session.id, newKernel: !suppliedId, state: keep ? "alive" : "closed", kernelClosed: !keep,
    ...(evicted ? { evictedKernel: evicted } : {}), project: session.project, environmentRevision: session.revision,
    backend, sandboxed: backend === "docker", memoryLimitEnforced: session.memoryLimitEnforced };
}
