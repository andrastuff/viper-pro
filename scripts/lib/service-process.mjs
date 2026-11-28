// Process helpers for scripts/service.mjs: find who listens on a port, read a command line, stop a process tree.
// Plain Node, no dependencies; Windows (netstat/PowerShell/taskkill), macOS (lsof/ps), Linux (ss or lsof/ps).
import { spawnSync } from "node:child_process";
import fs from "node:fs";

export const WINDOWS = process.platform === "win32";

/** PIDs listening on `port` from `netstat -ano` (Windows). */
export function parseNetstat(text, port) {
  const pids = new Set();
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] !== "TCP" || parts[3] !== "LISTENING") continue;
    if (parts[1]?.endsWith(`:${port}`) && /^\d+$/.test(parts[4] ?? "")) pids.add(Number(parts[4]));
  }
  return [...pids].filter((pid) => pid > 0);
}

/** PIDs listening on `port` from `ss -ltnpH` (Linux). */
export function parseSs(text, port) {
  const pids = new Set();
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (!parts[3]?.endsWith(`:${port}`)) continue;
    for (const match of line.matchAll(/pid=(\d+)/g)) pids.add(Number(match[1]));
  }
  return [...pids];
}

/** PIDs from `lsof -t` output (one per line). */
export function parseLsof(text) {
  return [...new Set(text.split(/\r?\n/).map((line) => Number(line.trim())).filter((pid) => Number.isInteger(pid) && pid > 0))];
}

const capture = (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 15000 });
  return result.status === 0 ? result.stdout : "";
};

export function listeners(port) {
  if (WINDOWS) return parseNetstat(capture("netstat", ["-ano", "-p", "TCP"]) + capture("netstat", ["-ano", "-p", "TCPv6"]), port);
  if (process.platform === "linux") {
    const viaSs = parseSs(capture("ss", ["-ltnpH"]), port);
    if (viaSs.length) return viaSs;
  }
  return parseLsof(capture("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]));
}

export function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
}

export function commandLine(pid) {
  if (WINDOWS) {
    return capture("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`]).trim();
  }
  return capture("ps", ["-ww", "-o", "command=", "-p", String(pid)]).trim();
}

export function unixParentPid(pid) {
  return Number(capture("ps", ["-o", "ppid=", "-p", String(pid)]).trim());
}

/** Stops a process and its children. Unix: SIGTERM to the group (or the pid), SIGKILL after `graceMs`. */
export async function stopTree(pid, { group = false, graceMs = 15000 } = {}) {
  if (!alive(pid)) return true;
  if (WINDOWS) {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    try { process.kill(group ? -pid : pid, "SIGTERM"); } catch { /* already gone */ }
    const deadline = Date.now() + graceMs;
    while (alive(pid) && Date.now() < deadline) await sleep(250);
    if (alive(pid)) { try { process.kill(group ? -pid : pid, "SIGKILL"); } catch { /* gone */ } }
  }
  for (let i = 0; i < 40 && alive(pid); i += 1) await sleep(250);
  return !alive(pid);
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Container detection, same rule as core (apps/core/src/config/container.ts): /.dockerenv (Docker),
 * /run/.containerenv (Podman); VIPER_CONTAINER=true|false overrides.
 */
export function inContainer(env = process.env, exists = fs.existsSync) {
  const flag = env.VIPER_CONTAINER?.trim();
  if (flag === "true" || flag === "false") return flag === "true";
  return exists("/.dockerenv") || exists("/run/.containerenv");
}
