import path from "node:path";
import { checkDockerStatus } from "../tools/os/docker.js";
import { DockerSandboxEngine } from "./docker-engine.js";
import { NativeSandboxEngine } from "./native-engine.js";
import { SshSandboxEngine } from "./ssh-engine.js";
import { CloudSandboxEngine } from "./cloud-engine.js";
import type { SandboxEngineType, SandboxExecutionOptions, SandboxExecutionResult, SandboxStatus } from "./types.js";

const DOCKER_CHECK_TTL_MS = 20_000;

export class AdaptiveSandboxRunner {
  private readonly dockerEngine: DockerSandboxEngine;
  private readonly nativeEngine: NativeSandboxEngine;
  private readonly sshEngine: SshSandboxEngine;
  private readonly cloudEngine: CloudSandboxEngine;
  private readonly root: string;

  private cachedDockerStatus?: { available: boolean; daemonRunning: boolean; version?: string | undefined; timestamp: number } | undefined;

  constructor(workspaceRoot?: string) {
    this.root = path.resolve(workspaceRoot ?? process.cwd());
    this.dockerEngine = new DockerSandboxEngine(this.root);
    this.nativeEngine = new NativeSandboxEngine(this.root);
    this.sshEngine = new SshSandboxEngine();
    this.cloudEngine = new CloudSandboxEngine();
  }

  public get workspaceRoot(): string {
    return this.root;
  }

  public async getDockerState(): Promise<{ available: boolean; daemonRunning: boolean; version?: string | undefined }> {
    const now = Date.now();
    if (this.cachedDockerStatus && (now - this.cachedDockerStatus.timestamp) < DOCKER_CHECK_TTL_MS) {
      return this.cachedDockerStatus;
    }

    try {
      const status = await checkDockerStatus();
      this.cachedDockerStatus = {
        available: status.available,
        daemonRunning: status.daemonRunning,
        version: status.version,
        timestamp: now,
      };
      return this.cachedDockerStatus;
    } catch {
      this.cachedDockerStatus = {
        available: false,
        daemonRunning: false,
        timestamp: now,
      };
      return this.cachedDockerStatus;
    }
  }

  public async getStatus(): Promise<SandboxStatus> {
    const docker = await this.getDockerState();
    const activeEngine: SandboxEngineType = docker.daemonRunning ? "docker" : "native";

    return {
      activeEngine,
      dockerAvailable: docker.available,
      dockerDaemonRunning: docker.daemonRunning,
      dockerVersion: docker.version,
      workspaceRoot: this.root,
      defaultMemoryLimit: "2g",
      defaultCpuLimit: "2.0",
    };
  }

  public async execute(options: SandboxExecutionOptions): Promise<SandboxExecutionResult> {
    const preference = options.preferEngine ?? "auto";
    if (preference === "ssh") return this.sshEngine.execute(options);
    if (preference === "cloud") return this.cloudEngine.execute(options);
    if (preference === "native" || (options.unrestricted && options.cwd !== undefined && preference === "auto")) return this.nativeEngine.execute(options);
    return this.dockerOrNative(options, preference === "docker");
  }

  /** Docker when its daemon runs; an explicit Docker request fails without it, while auto mode falls back to the bounded native sandbox. */
  private async dockerOrNative(options: SandboxExecutionOptions, dockerRequired: boolean): Promise<SandboxExecutionResult> {
    const docker = await this.getDockerState();
    if (docker.daemonRunning) return this.dockerEngine.execute(options);
    if (dockerRequired) throw new Error("Docker sandbox requested, but Docker daemon is not available or running.");
    return this.nativeEngine.execute(options);
  }
}

// Global default singleton
let defaultRunner: AdaptiveSandboxRunner | undefined;

export function getAdaptiveSandbox(workspaceRoot?: string): AdaptiveSandboxRunner {
  const root = path.resolve(workspaceRoot ?? process.cwd());
  if (!defaultRunner || root !== defaultRunner.workspaceRoot) {
    defaultRunner = new AdaptiveSandboxRunner(root);
  }
  return defaultRunner;
}
