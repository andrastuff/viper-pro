import { executeProgram } from "./shell.js";
import type { ShellExecResult } from "./types.js";
export interface DockerStatus { readonly available: boolean; readonly daemonRunning: boolean; readonly version?: string; readonly error?: string }
export interface DockerContainer { readonly id: string; readonly names: string; readonly image: string; readonly status: string; readonly state: string; readonly ports: string }
export interface DockerPsResult { readonly available: boolean; readonly containers: readonly DockerContainer[]; readonly totalCount: number; readonly truncated?: boolean; readonly error?: string }
export interface DockerLogsOptions { readonly container: string; readonly tail?: number | undefined }
export interface DockerLogsResult { readonly container: string; readonly logs: string; readonly exitCode: number; readonly truncated?: boolean }
export interface DockerExecOptions { readonly container: string; readonly command: string; readonly user?: string | undefined; readonly workingDir?: string | undefined }
export interface DockerComposeOptions { readonly action: "up" | "down" | "restart" | "ps" | "logs" | "build";
  readonly composeFile?: string | undefined; readonly cwd?: string | undefined; readonly detached?: boolean | undefined }
export type DockerRun = (args: string[], timeoutMs?: number, cwd?: string) => Promise<ShellExecResult>;
const docker: DockerRun = (args, timeoutMs = 20000, cwd) => executeProgram("docker", args, { timeoutMs, ...(cwd ? { cwd } : {}) });
function containerName(name: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)) throw new Error("Invalid container name"); return name;
}
export async function checkDockerStatus(): Promise<DockerStatus> {
  const version = await docker(["--version"], 5000);
  if (version.exitCode !== 0) return { available: false, daemonRunning: false, error: "Docker CLI unavailable" };
  const info = await docker(["info", "--format", "{{.ServerVersion}}"], 8000);
  return { available: true, daemonRunning: info.exitCode === 0, version: version.stdout.trim(),
    ...(info.exitCode === 0 ? {} : { error: "Docker daemon unavailable" }) };
}
// A tab separated table is ~10x smaller than `{{json .}}`: a busy host overflowed the shell capture
// limit (16 KiB), the elision marker corrupted one line and JSON.parse failed the whole tool.
const PS_COLUMNS = ["{{.ID}}", "{{.Names}}", "{{.Image}}", "{{.Status}}", "{{.State}}", "{{.Ports}}"];
/**
 * Rows are trusted only when all six columns are present. The capture elides the middle of long
 * stdout, so a row can arrive cut in half; dropping it keeps the rest of the listing usable.
 */
function parseContainerTable(stdout: string): DockerContainer[] {
  const containers: DockerContainer[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const fields = line.split("\t");
    if (fields.length !== PS_COLUMNS.length) continue;
    const [id, names, image, status, state, ports] = fields as [string, string, string, string, string, string];
    if (!id || !names) continue;
    containers.push({ id, names, image, status, state, ports });
  }
  return containers;
}
export async function listDockerContainers(all = false, run: DockerRun = docker): Promise<DockerPsResult> {
  const result = await run(["ps", ...(all ? ["-a"] : []), "--format", PS_COLUMNS.join("\t")]);
  if (result.exitCode !== 0) return { available: false, containers: [], totalCount: 0, error: "Docker container listing unavailable" };
  const containers = parseContainerTable(result.stdout);
  return { available: true, containers, totalCount: containers.length, truncated: result.truncated ?? false };
}
export async function getDockerLogs(options: DockerLogsOptions): Promise<DockerLogsResult> {
  const name = containerName(options.container); const tail = options.tail ?? 100;
  if (!Number.isInteger(tail) || tail < 1 || tail > 500) throw new Error("Invalid log limit");
  const result = await docker(["logs", "--tail", String(tail), name]);
  return { container: name, logs: result.stdout + result.stderr, exitCode: result.exitCode, truncated: result.truncated ?? false };
}
export async function executeInsideContainer(options: DockerExecOptions) {
  const name = containerName(options.container);
  if (options.user && !/^[a-zA-Z0-9_:-]{1,64}$/.test(options.user)) throw new Error("Invalid container user");
  return docker(["exec", ...(options.user ? ["-u", options.user] : []), ...(options.workingDir ? ["-w", options.workingDir] : []),
    name, "sh", "-lc", options.command], 60000);
}
export async function manageDockerCompose(options: DockerComposeOptions) {
  if (!["up", "down", "restart", "ps", "logs", "build"].includes(options.action)) throw new Error("Invalid compose action");
  return docker(["compose", ...(options.composeFile ? ["-f", options.composeFile] : []), options.action,
    ...(options.action === "up" && options.detached !== false ? ["-d"] : [])], 120000, options.cwd);
}
