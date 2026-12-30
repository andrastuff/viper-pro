import fs from "node:fs/promises";
import path from "node:path";
import type { TrustedScope } from "viper-engine";
import type { AppConfig } from "../config/env.js";
import { WorkspaceStore, type WorkspaceRecord } from "./store.js";
import { operatorFor } from "./access.js";
import { PythonRuntime } from "../python/runtime.js";
import { PythonWorkspace } from "../python/workspace.js";
import { JobManager } from "../jobs/manager.js";
import { SkillEngine } from "../skills/index.js";
import { workspacePath } from "../tools/os/workspace.js";
import { ProgressStore } from "./progress.js";
import { progressReader } from "./progress-view.js";
import { evolutionRoot } from "./evolution-root.js";
import { AdaptiveSandboxRunner } from "../sandbox/adaptive-runner.js";
import { workspaceIsolation, type WorkspaceIsolation } from "../sandbox/isolation.js";
import { ResourceGate } from "../runtime/resource-gate.js";
export interface WorkspaceResources { isolation: WorkspaceIsolation; workspaceRoot: string; python: PythonWorkspace; jobs: JobManager; skills: SkillEngine; requireDocker: boolean; progress: ProgressStore }
export class WorkspaceResourcesPool {
  private cache = new Map<string, Promise<WorkspaceResources>>(); private closed = false;
  private readonly kernelGate: ResourceGate; private readonly jobGate: ResourceGate;
  constructor(readonly store: WorkspaceStore, private readonly config: AppConfig, private readonly verified: boolean,
    private readonly ownerActor: () => string | null | undefined = () => undefined,
    /** Agents built in Settings: true when the owner ticked a tool that reaches the server itself; undefined for other accounts. */
    private readonly agentHost: (actorId: string) => boolean | undefined = () => undefined) {
    this.kernelGate = new ResourceGate("Python kernel", config.access.maxKernels); this.jobGate = new ResourceGate("Job", config.access.maxJobs);
  }
  /**
   * Interim until onboarding accounts ship (PLAN-AUTH-ONBOARDING.md at the repo root): local mode without verified identities is
   * a personal machine, so its user is the super user. Multi-user mode always needs verified auth (enforced at start).
   */
  operator(scope: TrustedScope) {
    const agent = this.agentHost(scope.actorId);
    if (agent !== undefined) return agent;
    const owner = this.ownerActor(); // after onboarding only the owner account is the super user
    if (owner) return scope.actorId === owner || operatorFor(scope, this.config.access.operators);
    if (!this.verified) return this.config.access.mode === "local";
    return operatorFor(scope, this.config.access.operators);
  }
  async resolve(scope: TrustedScope, id?: string, write = false) {
    if (this.closed) throw new Error("Workspace runtime is shutting down");
    const record = id ? await this.store.get(scope, id, write) : await this.store.personal(scope);
    if (record.kind === "evolution" && !this.operator(scope)) throw new Error("Operator workspace access denied");
    const agent = this.agentHost(scope.actorId), key = agent ? `${record.id}:host` : record.id; // ticking a host tool later needs new resources
    if (!this.cache.has(key)) {
      if (this.cache.size >= this.config.access.maxWorkspaces) throw new Error("Active workspace capacity reached");
      this.cache.set(key, this.create(record, this.operator(scope), ownerHome(record, this.operator(scope) && agent === undefined)).catch(error => { this.cache.delete(key); throw error; }));
    }
    return { ...await this.cache.get(key)!, workspace: record, scope, operator: this.operator(scope) };
  }
  /** `home`: works in the owner's own folder; an agent with host tools still keeps a folder of its own. */
  private async create(record: WorkspaceRecord, operator: boolean, home: boolean): Promise<WorkspaceResources> {
    const data = path.resolve(this.config.access.dataRoot ?? path.join(this.config.workspaceRoot, ".viper/data"));
    await fs.mkdir(data, { recursive: true, mode: 0o700 });
    const root = record.kind === "evolution" ? await evolutionRoot(this.store, this.config.workspaceRoot, record.id)
      : home ? this.config.workspaceRoot : await workspacePath(data, path.join("workspaces", record.id));
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    // Per-role policy from operator config (VIPER_SANDBOX_MODE); never widened by the agent.
    const dockerRunning = (await new AdaptiveSandboxRunner(root).getDockerState()).daemonRunning;
    const mode = !operator || record.kind === "shared" ? "docker-required" : this.config.sandboxMode;
    const isolation = workspaceIsolation({ mode, operator: operator && record.kind !== "shared", dockerRunning, containerized: this.config.container.isolates });
    const requireDocker = isolation.requireDocker;
    const progress = new ProgressStore(this.store.pool, record.id);
    const skills = new SkillEngine(this.config.skillsDir, { workspaceRoot: root, ...(this.config.python ? { python: this.config.python } : {}), envAllowlist: operator ? this.config.skillEnvAllowlist : [] });
    await skills.init();
    const python = new PythonWorkspace(new PythonRuntime({ ...this.config.workspacePython, backend: requireDocker ? "docker" : this.config.workspacePython.backend }, root, this.config.python), progressReader(progress), this.kernelGate);
    const jobs = new JobManager(root, { python, requireDocker, admission: this.jobGate, unrestricted: ownerHome(record, operator) });
    return { isolation, workspaceRoot: root, python, jobs, skills, requireDocker, progress };
  }
  async close() {
    this.closed = true;
    const results = await Promise.allSettled([...this.cache.values()].map(async value => { const r = await value; try { await r.jobs.close(); } finally { await r.python.close(); } }));
    if (results.some(result => result.status === "rejected")) throw new Error("Workspace cleanup unconfirmed");
    this.cache.clear();
  }
  async refreshAllSkills(): Promise<number> {
    let count = 0;
    for (const pending of [...this.cache.values()]) {
      try {
        const res = await pending;
        await res.skills.refresh();
        count += 1;
      } catch {}
    }
    return count;
  }
}
/**
 * Interim (PLAN-AUTH-ONBOARDING.md, capability "Viper root access"): the owner's private workspace is Viper's own
 * root, so Viper can read and repair itself and the owner's existing projects/* stay reachable. Other users keep an
 * isolated data folder.
 */
function ownerHome(record: WorkspaceRecord, operator: boolean) { return operator && record.kind === "private"; }
