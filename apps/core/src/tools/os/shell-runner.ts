import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { shellEnvironment } from "./shell-environment.js";
import { stopOwnedTree } from "./process-tree.js";
import type { ShellExecOptions, ShellExecResult } from "./types.js";

function capture(limit: number) {
  const decoder = new StringDecoder("utf8"); let size = 0; let text = ""; let truncated = false;
  return { add(chunk: Buffer) {
    const remaining = Math.max(0, limit - size); const part = chunk.subarray(0, remaining);
    size += part.length; text += decoder.write(part); truncated ||= chunk.length > remaining;
  }, result: () => ({ text, truncated }) };
}
export function spawnShell(executable: string, args: readonly string[], command: string, options: ShellExecOptions): Promise<ShellExecResult> {
  const started = Date.now(); const stdout = capture(options.maxBufferBytes ?? 16384); const stderr = capture(options.maxBufferBytes ?? 16384);
  return new Promise(resolve => {
    const child = spawn(executable, [...args], { cwd: options.cwd, env: shellEnvironment(options.env),
      windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    let finished = false; let timedOut = false; let cancelled = false; let stoppingStarted = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let stopping = Promise.resolve();
    const finish = (code: number) => {
      if (finished) return; finished = true; clearTimeout(timer); clearTimeout(grace);
      options.signal?.removeEventListener("abort", abort);
      void stopping.finally(() => resolve({ command, stdout: stdout.result().text, stderr: stderr.result().text,
        exitCode: code, durationMs: Date.now() - started, timedOut, cancelled,
        truncated: stdout.result().truncated || stderr.result().truncated }));
    };
    const stop = () => {
      if (finished || stoppingStarted) return; stoppingStarted = true; clearTimeout(timer);
      stopping = child.pid === undefined ? Promise.resolve() : stopOwnedTree(child.pid, true);
      grace = setTimeout(() => {
        if (child.pid !== undefined) stopping = stopOwnedTree(child.pid, true);
        child.stdout.destroy(); child.stderr.destroy(); finish(cancelled ? 130 : 124);
      }, 3500);
    };
    const abort = () => { cancelled = true; stop(); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, options.timeoutMs ?? 60000);
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    child.stdout.on("data", (chunk: Buffer) => stdout.add(chunk)); child.stderr.on("data", (chunk: Buffer) => stderr.add(chunk));
    child.once("error", (error: NodeJS.ErrnoException) => {
      const code = /^(ENOENT|EACCES|EPERM|ENOEXEC)$/.test(error.code ?? "") ? error.code : "UNAVAILABLE";
      stderr.add(Buffer.from(`Executable could not be started (${code})`)); finish(1);
    });
    child.once("close", code => finish(cancelled ? 130 : timedOut ? 124 : code ?? 1));
  });
}
