import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, type WriteStream } from "node:fs";
import { finished } from "node:stream/promises";
import path from "node:path";
import { stopOwnedChild } from "../tools/os/process-tree.js";
import { shellEnvironment } from "../tools/os/shell-environment.js";
import { inWorkSlice } from "../tools/os/work-slice.js";
import { JOB_LOG_CAP_BYTES } from "../config/limits.js";
import type { JobMeta, JobSpec } from "./types.js";
import { waitFor } from "./readouts.js";
export class RunningJob {
  readonly child: ChildProcess; readonly done: Promise<void>;
  private resolve!: () => void; private finishing = false; private cancelled = false; private timedOut = false;
  private timer: ReturnType<typeof setTimeout>; private streams: WriteStream[];
  private stopping: Promise<boolean> | undefined;
  constructor(readonly meta: JobMeta, spec: JobSpec, directory: string, cwd: string,
    private readonly save: () => Promise<void>, private readonly release: () => void) {
    this.cleanup = spec.cleanup;
    this.streams = ["stdout", "stderr"].map(name => createWriteStream(path.join(directory, name + ".log"), { mode: 0o600, flags: "wx" }));
    this.done = new Promise(resolve => { this.resolve = resolve; });
    const run = inWorkSlice(spec.binary, spec.args);
    this.child = spawn(run.binary, run.args, { cwd, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], env: shellEnvironment({ ...spec.env, VIPER_JOB_ID: meta.id }) });
    meta.pid = this.child.pid;
    this.capture(this.streams[0]!, "stdoutBytes", this.child.stdout); this.capture(this.streams[1]!, "stderrBytes", this.child.stderr);
    this.timer = setTimeout(() => { this.timedOut = true; void this.stop().catch(() => undefined); }, meta.timeoutMs);
    this.child.once("error", error => { void this.finish(null, null, error); });
    this.child.once("close", (code, signal) => { void this.finish(code, signal); });
  }
  private readonly cleanup: JobSpec["cleanup"];
  cancel() { this.cancelled = true; return this.stop(); }
  stop() {
    return this.stopping ??= this.stopNow().finally(() => { this.stopping = undefined; });
  }
  private async stopNow() {
    const child = this.child;
    await stopOwnedChild(child);
    await waitFor(this.done, 8000);
    if (this.meta.state !== "lost" && this.meta.state !== "running") return true;
    const confirmed = child.exitCode !== null || child.signalCode !== null;
    const cleanup = await this.clean();
    if (confirmed && cleanup) { this.meta.state = "cancelled"; this.meta.endedAt = Date.now(); await this.save(); this.release(); return true; }
    this.meta.state = "lost"; this.meta.error = "Process/container cleanup unconfirmed. Inspect before retrying.";
    await this.save(); return false;
  }
  private capture(sink: WriteStream, key: "stdoutBytes" | "stderrBytes", source: ChildProcess["stdout"]) {
    sink.on("error", () => { void this.stop().catch(() => undefined); });
    source?.on("data", (chunk: Buffer) => {
      const before = this.meta[key]; this.meta[key] += chunk.length;
      if (this.meta[key] > JOB_LOG_CAP_BYTES) this.meta.logTruncated = true;
      const remaining = Math.max(0, JOB_LOG_CAP_BYTES - before); if (!remaining || sink.destroyed) return;
      if (!sink.write(chunk.subarray(0, remaining))) { source.pause(); sink.once("drain", () => source.resume()); }
    });
  }
  private async clean() { try { return this.cleanup ? await this.cleanup() : true; } catch { return false; } }
  private async finish(code: number | null, signal: NodeJS.Signals | null, failure?: Error) {
    if (this.finishing) return; this.finishing = true; clearTimeout(this.timer);
    try {
      const logs = await Promise.all(this.streams.map(async stream => {
        const done = finished(stream).then(() => true, () => false); stream.end(); return done;
      }));
      const clean = await this.clean();
      Object.assign(this.meta, { exitCode: code, signal, endedAt: Date.now(), state: terminal(this.cancelled, this.timedOut, clean, code, failure),
        ...(!clean ? { error: "Container cleanup unconfirmed; inspect task-owned container before retrying." } : {}) });
      if (failure) this.meta.error = "Process could not complete: " + failure.name;
      if (logs.includes(false) && clean) { this.meta.state = "failed"; this.meta.error = "Job log persistence failed; output is incomplete"; }
      await this.save(); if (clean) this.release();
    } catch { this.meta.state = "lost"; this.meta.error = "Job completion metadata could not be persisted"; }
    finally { this.resolve(); }
  }
}
function terminal(cancelled: boolean, timedOut: boolean, clean: boolean, code: number | null, failure?: Error) {
  if (!clean) return "lost";
  if (timedOut) return "timed_out";
  if (cancelled) return "cancelled";
  return code === 0 && !failure ? "succeeded" : "failed";
}
