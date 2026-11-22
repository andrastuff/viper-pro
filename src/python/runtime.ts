import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { executeProgram } from "../tools/os/shell.js";
import { cleanupContainer } from "../sandbox/docker-cleanup.js";
import type { PythonConfig, ProcessCommand, RunProgram, RuntimeIdentity } from "./types.js";
import { PythonPaths } from "./paths.js";
import { PythonOperationError, safeDiagnostic } from "./errors.js";
import { TOOL_TIMEOUT_MAX_MS } from "../config/limits.js";
export class PythonRuntime {
  readonly paths: PythonPaths;
  private identityPromise: Promise<RuntimeIdentity> | undefined;
  constructor(readonly config: PythonConfig, workspace: string, private readonly executable?: string,
    readonly run: RunProgram = executeProgram) { this.paths = new PythonPaths(path.resolve(workspace), config.backend); }
  identity() {
    return this.identityPromise ??= this.probe().catch(error => { this.identityPromise = undefined; throw error; });
  }
  async command(python: string | undefined, args: readonly string[], network = false): Promise<ProcessCommand> {
    if (this.config.backend === "native") return { binary: python ?? await this.basePython(), args };
    const root = await fs.realpath(this.paths.workspace), name = "viper-python-" + randomUUID();
    return { binary: "docker", container: name, args: ["run", "--rm", "--pull=never", "-i", "--name", name,
      "--memory=" + this.config.memoryMb + "m", "--cpus=2", "--pids-limit=100", "--cap-drop=ALL",
      "--security-opt=no-new-privileges", "--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m",
      "--network=" + (network ? "bridge" : "none"), "-v", root.replace(/\\/g, "/") + ":/workspace", "-w", "/workspace",
      this.config.image, python ?? "python", ...args] };
  }
  async execute(python: string | undefined, args: readonly string[], deadline: number, signal?: AbortSignal, network = false) {
    signal?.throwIfAborted(); const command = await this.command(python, args, network);
    const timeoutMs = Math.max(1, Math.min(TOOL_TIMEOUT_MAX_MS, deadline - Date.now()));
    if (deadline <= Date.now()) throw new Error("Python operation deadline exceeded");
    try {
      const result = await this.run(command.binary, command.args, { cwd: this.paths.workspace, timeoutMs, maxBufferBytes: 49152, signal,
        env: { PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1", OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1" } });
      if (result.exitCode !== 0 || result.truncated) throw new PythonOperationError(result.timedOut ? "PYTHON_TIMEOUT" : "PYTHON_COMMAND_FAILED", safeDiagnostic(result.stderr || result.stdout));
      return result.stdout;
    } finally {
      if (command.container && !await cleanupContainer(command.container, this.run)) throw new Error("Python container cleanup unconfirmed; inspect task-owned container " + command.container);
    }
  }
  async cleanup(command: ProcessCommand) { return !command.container || cleanupContainer(command.container, this.run); }
  private async basePython() {
    if (this.executable) return this.executable;
    const local = path.resolve(".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
    return await fs.access(local).then(() => local, () => process.platform === "win32" ? "python" : "python3");
  }
  private async probe(): Promise<RuntimeIdentity> {
    const text = await this.execute(undefined, ["-I", "-c", "import sys,json;print(json.dumps({'version':sys.version,'base':sys.base_prefix}))"], Date.now() + 20000);
    const data = JSON.parse(text) as { version: string; base: string };
    const fingerprint = createHash("sha256").update(JSON.stringify([this.config.backend, await this.imageIdentity(), data])).digest("hex");
    return { fingerprint, pythonVersion: data.version.split(" ")[0]! };
  }
  private async imageIdentity() {
    if (this.config.backend === "native") return "";
    const result = await this.run("docker", ["image", "inspect", this.config.image, "--format", "{{.Id}}"], { timeoutMs: 5000, maxBufferBytes: 1024 });
    if (result.exitCode !== 0 || !/^sha256:[a-f0-9]{64}$/.test(result.stdout.trim())) throw new Error("Docker Python image unavailable; prepare the configured image before running");
    return result.stdout.trim();
  }
}
