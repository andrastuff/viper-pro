export type SandboxEngineType = "docker" | "native" | "ssh" | "cloud";

export interface CloudSandboxConfig {
  readonly endpoint: string;
  readonly token?: string | undefined;
  readonly provider?: "modal" | "daytona" | "custom" | undefined;
}

export interface SshSandboxConfig {
  readonly host: string;
  readonly user?: string | undefined;
  readonly port?: number | undefined;
  readonly identityFile?: string | undefined;
  readonly remoteWorkdir?: string | undefined;
}

export interface DockerSandboxConfig {
  readonly image?: string | undefined;
  readonly memoryLimit?: string | undefined; // e.g. "2g", "512m"
  readonly cpuLimit?: string | undefined;    // e.g. "2.0", "1.0"
  readonly networkMode?: "bridge" | "host" | "none" | undefined;
  readonly readOnlyRootFs?: boolean | undefined;
  readonly pidsLimit?: number | undefined;
}

export interface SandboxExecutionOptions {
  readonly command: string;
  readonly cwd?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxBufferBytes?: number | undefined;
  readonly env?: Record<string, string> | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly preferEngine?: "auto" | "docker" | "native" | "ssh" | "cloud" | undefined;
  readonly dockerConfig?: DockerSandboxConfig | undefined;
  readonly sshConfig?: SshSandboxConfig | undefined;
  readonly cloudConfig?: CloudSandboxConfig | undefined;
  /** Owner (super user): cwd may be any host folder; such a run is native (a container only mounts the workspace). */
  readonly unrestricted?: boolean | undefined;
}

export interface SandboxExecutionResult {
  readonly engine: SandboxEngineType;
  readonly command: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly timedOut: boolean;
  readonly cancelled: boolean;
  readonly sandboxed: boolean;
  readonly containerId?: string | undefined;
  readonly cleanupConfirmed?: boolean | undefined;
  readonly warning?: string | undefined;
}

export interface SandboxStatus {
  readonly activeEngine: SandboxEngineType;
  readonly dockerAvailable: boolean;
  readonly dockerDaemonRunning: boolean;
  readonly dockerVersion?: string | undefined;
  readonly workspaceRoot: string;
  readonly defaultMemoryLimit: string;
  readonly defaultCpuLimit: string;
}
