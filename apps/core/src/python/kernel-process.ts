import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { stopOwnedChild } from "../tools/os/process-tree.js";
import { shellEnvironment } from "../tools/os/shell-environment.js";
import { inWorkSlice } from "../tools/os/work-slice.js";
import { PythonRuntime } from "./runtime.js";
import type { ProcessCommand } from "./types.js";
import { KERNEL_SOURCE } from "./kernel-source.js";
import { PythonOperationError } from "./errors.js";
export interface KernelReply { type: string; id?: string; ok?: boolean; stdout?: string; stderr?: string; truncated?: boolean; memoryLimitEnforced?: boolean }
export class KernelProcess {
  private buffer = ""; private marker = "viper-" + randomUUID() + ":";
  private pending: { resolve(value: KernelReply): void; reject(error: Error): void } | undefined;
  private child: ChildProcessWithoutNullStreams | undefined; private command: ProcessCommand | undefined;
  private closing: Promise<void> | undefined; private noise = 0;
  constructor(private readonly runtime: PythonRuntime) {}
  async start(python: string, project: string) {
    const config = this.runtime.config, root = config.backend === "docker" ? "/workspace" : this.runtime.paths.workspace;
    const working = await this.runtime.paths.runtimePath(await this.runtime.paths.taskDirectory(project));
    this.command = await this.runtime.command(python, ["-I", "-X", "utf8", "-u", "-c", KERNEL_SOURCE, this.marker, root, working, String(config.maxOutputBytes), String(config.memoryMb)]);
    const ready = this.response();
    const run = inWorkSlice(this.command.binary, this.command.args);
    this.child = spawn(run.binary, run.args, { cwd: this.runtime.paths.workspace, windowsHide: true,
      detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], env: shellEnvironment({ PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1",
        OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1", MKL_NUM_THREADS: "1", NUMEXPR_NUM_THREADS: "1", MPLCONFIGDIR: root + "/.viper/cache/matplotlib",
        VIPER_PRO_WORKSPACE_ROOT: root, VIPER_PROJECT_ROOT: working }) });
    this.child.stdout.setEncoding("utf8"); this.child.stdout.on("data", (data: string) => this.consume(data));
    this.child.stderr.on("data", (data: Buffer) => {
      this.noise += data.length;
      if (this.noise > 65536) { this.fail("Kernel diagnostics exceeded limit"); void this.close().catch(() => undefined); }
    });
    this.child.once("error", () => this.fail("Python kernel could not start; inspect environment/runtime"));
    this.child.once("exit", () => this.fail("Python kernel exited; state is lost, open a new kernel"));
    const timer = setTimeout(() => this.fail("Python kernel startup timed out"), 15000);
    try { const reply = await ready; if (reply.type !== "ready") throw new Error("Invalid kernel handshake"); return reply; }
    catch (error) { await this.close(); throw error; } finally { clearTimeout(timer); }
  }
  async execute(request: Record<string, unknown>) {
    if (!this.child || this.closing) throw new Error("Python kernel is closed; open a new kernel");
    const response = this.response(); this.child.stdin.write(JSON.stringify(request) + "\n", error => { if (error) this.fail("Python kernel input failed"); });
    const reply = await response;
    if (reply.type !== "result" || reply.id !== request.id) throw new Error("Invalid Python kernel response"); return reply;
  }
  close() {
    return this.closing ??= (async () => {
      this.fail("Python kernel closed; state is lost");
      const child = this.child;
      if (child) {
        await stopChild(child);
        child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy(); child.unref();
      }
      if (this.command && !await this.runtime.cleanup(this.command)) throw new PythonOperationError("KERNEL_CLEANUP_UNCONFIRMED", "Inspect task-owned container " + this.command.container + " before retrying; cleanup is unconfirmed.");
    })().catch(error => { this.closing = undefined; throw error; });
  }
  private response() {
    if (this.pending) throw new Error("Python kernel is busy");
    return new Promise<KernelReply>((resolve, reject) => { this.pending = { resolve, reject }; });
  }
  private fail(message: string) { const pending = this.pending; this.pending = undefined; pending?.reject(new Error(message)); }
  private consume(data: string) {
    this.buffer += data;
    if (Buffer.byteLength(this.buffer) > 1048576) { this.fail("Python kernel output exceeded protocol limit"); void this.close().catch(() => undefined); return; }
    let newline: number;
    while ((newline = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, newline); this.buffer = this.buffer.slice(newline + 1);
      const position = line.indexOf(this.marker);
      if (position < 0) { this.noise += Buffer.byteLength(line); continue; }
      try { const reply = JSON.parse(line.slice(position + this.marker.length)) as KernelReply;
        const pending = this.pending; this.pending = undefined; pending?.resolve(reply); }
      catch { this.fail("Invalid kernel protocol response"); }
    }
    if (this.noise > 65536) { this.fail("Kernel diagnostics exceeded limit"); void this.close().catch(() => undefined); }
  }
}
async function stopChild(child: ChildProcessWithoutNullStreams) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const exited = new Promise<boolean>(resolve => child.once("exit", () => resolve(true)));
  try {
    await stopOwnedChild(child);
    const stopped = await Promise.race([exited, new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 2000); })]);
    if (!stopped) throw new PythonOperationError("KERNEL_CLEANUP_UNCONFIRMED", "Native kernel termination was not confirmed; inspect task-owned PID " + child.pid + " before retrying.");
  } finally { clearTimeout(timer); }
}
