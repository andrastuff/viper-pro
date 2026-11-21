import { executeShell } from "./shell.js";
import type { ShellExecResult } from "./types.js";

export interface DockerStatus {
  readonly available: boolean;
  readonly daemonRunning: boolean;
  readonly version?: string | undefined;
  readonly error?: string | undefined;
}

export interface DockerContainer {
  readonly id: string;
  readonly names: string;
  readonly image: string;
  readonly status: string;
  readonly state: string;
  readonly ports: string;
}

export interface DockerPsResult {
  readonly available: boolean;
  readonly containers: readonly DockerContainer[];
  readonly totalCount: number;
  readonly error?: string | undefined;
}

export interface DockerLogsOptions {
  readonly container: string;
  readonly tail?: number | undefined;
}

export interface DockerLogsResult {
  readonly container: string;
  readonly logs: string;
  readonly exitCode: number;
}

export interface DockerExecOptions {
  readonly container: string;
  readonly command: string;
  readonly user?: string | undefined;
  readonly workingDir?: string | undefined;
}

export interface DockerComposeOptions {
  readonly action: "up" | "down" | "restart" | "ps" | "logs" | "build";
  readonly composeFile?: string | undefined;
  readonly cwd?: string | undefined;
  readonly detached?: boolean | undefined;
}

/**
 * Checks if docker CLI is available and if the docker daemon is active.
 */
export async function checkDockerStatus(): Promise<DockerStatus> {
  const versionRes = await executeShell("docker --version", { timeoutMs: 5000 });
  if (versionRes.exitCode !== 0) {
    return {
      available: false,
      daemonRunning: false,
      error: "Docker CLI is not installed or not in system PATH",
    };
  }

  const version = versionRes.stdout.trim();

  // Test if daemon is responsive
  const infoRes = await executeShell("docker info --format '{{.ServerVersion}}'", { timeoutMs: 8000 });
  if (infoRes.exitCode !== 0) {
    return {
      available: true,
      daemonRunning: false,
      version,
      error: "Docker daemon is not running or current user lacks docker group/socket permissions",
    };
  }

  return {
    available: true,
    daemonRunning: true,
    version,
  };
}

/**
 * Lists docker containers with structured formatting.
 */
export async function listDockerContainers(all: boolean = false): Promise<DockerPsResult> {
  const status = await checkDockerStatus();
  if (!status.available || !status.daemonRunning) {
    return {
      available: false,
      containers: [],
      totalCount: 0,
      error: status.error,
    };
  }

  // Format as JSON lines using docker format
  const format = '{"id":"{{.ID}}","names":"{{.Names}}","image":"{{.Image}}","status":"{{.Status}}","state":"{{.State}}","ports":"{{.Ports}}"}';
  const flag = all ? "-a" : "";
  const res = await executeShell(`docker ps ${flag} --format '${format}'`, { timeoutMs: 15000 });

  if (res.exitCode !== 0) {
    return {
      available: true,
      containers: [],
      totalCount: 0,
      error: res.stderr || "Failed to list docker containers",
    };
  }

  const containers: DockerContainer[] = [];
  const lines = res.stdout.trim().split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      containers.push(JSON.parse(trimmed));
    } catch {
      // Skip malformed line
    }
  }

  return {
    available: true,
    containers,
    totalCount: containers.length,
  };
}

/**
 * Retrieves logs from a specific container.
 */
export async function getDockerLogs(options: DockerLogsOptions): Promise<DockerLogsResult> {
  const tail = options.tail ?? 100;
  const safeName = options.container.replace(/[^a-zA-Z0-9_\-.]/g, "");
  const res = await executeShell(`docker logs --tail ${tail} ${safeName}`, { timeoutMs: 20000 });

  return {
    container: safeName,
    logs: res.stdout + (res.stderr ? `\n[STDERR]\n${res.stderr}` : ""),
    exitCode: res.exitCode,
  };
}

/**
 * Executes a command inside a running Docker container.
 */
export async function executeInsideContainer(options: DockerExecOptions): Promise<ShellExecResult> {
  const safeName = options.container.replace(/[^a-zA-Z0-9_\-.]/g, "");
  const userFlag = options.user ? `-u ${options.user}` : "";
  const workDirFlag = options.workingDir ? `-w ${options.workingDir}` : "";

  const cmd = `docker exec ${userFlag} ${workDirFlag} ${safeName} ${options.command}`.replace(/\s+/g, " ").trim();
  return await executeShell(cmd, { timeoutMs: 60000 });
}

/**
 * Manages docker compose lifecycles (up, down, restart, logs, ps).
 */
export async function manageDockerCompose(options: DockerComposeOptions): Promise<ShellExecResult> {
  const fileFlag = options.composeFile ? `-f ${options.composeFile}` : "";
  let actionCmd = options.action;
  if (options.action === "up" && options.detached !== false) {
    actionCmd = "up -d" as unknown as typeof options.action;
  }

  const cmd = `docker compose ${fileFlag} ${actionCmd}`.replace(/\s+/g, " ").trim();
  return await executeShell(cmd, { cwd: options.cwd, timeoutMs: 120000 });
}
