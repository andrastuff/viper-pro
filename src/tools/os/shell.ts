import { spawn } from "node:child_process";
import { detectOs } from "./detector.js";
import type { ShellExecOptions, ShellExecResult } from "./types.js";

const DEFAULT_TIMEOUT_MS = 60_000; // 1 minute default
const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024; // 10 MB buffer

export async function executeShell(
  command: string,
  options: ShellExecOptions = {},
): Promise<ShellExecResult> {
  if (!command || typeof command !== "string" || !command.trim()) {
    throw new Error("Invalid command: command must be a non-empty string");
  }

  const osInfo = await detectOs();
  const startTime = Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBuffer = options.maxBufferBytes ?? DEFAULT_MAX_BUFFER;
  const cwd = options.cwd ?? process.cwd();

  let shellExecutable: string;
  let shellArgs: string[];

  if (osInfo.platform === "win32") {
    // Windows 11 PowerShell execution with UTF-8 console output and exit-code propagation
    const shell = osInfo.defaultShell || "powershell.exe";
    shellExecutable = shell;
    shellArgs = [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}; if ($LASTEXITCODE -ne $null -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`,
    ];
  } else {
    // Linux / Ubuntu bash execution
    shellExecutable = osInfo.defaultShell || "/bin/bash";
    shellArgs = ["-c", command];
  }

  return new Promise((resolve) => {
    let stdoutData = "";
    let stderrData = "";
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;

    const child = spawn(shellExecutable, shellArgs, {
      cwd,
      env: { ...process.env, ...options.env },
      windowsHide: true,
    });

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        // Force kill after 2s if still running
        setTimeout(() => {
          if (!child.killed) child.kill("SIGKILL");
        }, 2000);
      }, timeoutMs);
    }

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdoutData.length < maxBuffer) {
        stdoutData += chunk.toString("utf-8");
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      if (stderrData.length < maxBuffer) {
        stderrData += chunk.toString("utf-8");
      }
    });

    child.on("error", (error: Error) => {
      if (timer) clearTimeout(timer);
      resolve({
        command,
        stdout: stdoutData,
        stderr: `${stderrData}\nProcess Execution Error: ${error.message}`.trim(),
        exitCode: 1,
        durationMs: Date.now() - startTime,
        timedOut: false,
      });
    });

    child.on("close", (code: number | null) => {
      if (timer) clearTimeout(timer);
      resolve({
        command,
        stdout: stdoutData,
        stderr: stderrData,
        exitCode: code ?? (timedOut ? 124 : 0),
        durationMs: Date.now() - startTime,
        timedOut,
      });
    });
  });
}
