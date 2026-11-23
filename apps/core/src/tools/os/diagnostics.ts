import os from "node:os";
import { detectOs } from "./detector.js";
import { executeProgram, executeShell } from "./shell.js";
import { diskLines, posixSockets, windowsDisks, windowsSockets } from "./diagnostic-parsers.js";
import type { NetStatResult, ServiceStatusResult, SystemStatsResult } from "./types.js";
export async function getSystemStats(): Promise<SystemStatsResult> {
  const info = await detectOs(); const total = os.totalmem(), free = os.freemem();
  return { platform: info.platform + " (" + (info.distro || info.release) + ")", cpuCores: os.cpus().length, cpuLoadAvg: os.loadavg(),
    totalMemoryBytes: total, freeMemoryBytes: free, memoryUsagePercent: Math.round((total - free) / total * 100), diskStats: await disks() };
}
async function disks() {
  try {
    const windows = process.platform === "win32";
    const result = windows ? await executeShell("Get-PSDrive -PSProvider FileSystem | Select-Object Name,Used,Free | ConvertTo-Json", { timeoutMs: 10000 })
      : await executeProgram("df", ["-hP"], { timeoutMs: 10000 });
    if (result.exitCode !== 0) return undefined;
    return windows ? windowsDisks(result.stdout) : diskLines(result.stdout);
  } catch { return undefined; }
}
export async function getNetStat(filter: "listening" | "all" = "listening"): Promise<NetStatResult> {
  if (filter !== "listening" && filter !== "all") throw new Error("Invalid socket filter");
  const windows = process.platform === "win32";
  const result = await executeProgram(windows ? "netstat.exe" : "ss", windows ? ["-ano"] : ["-H", filter === "listening" ? "-lntu" : "-antu"], { timeoutMs: 10000, maxBufferBytes: 65536 });
  if (result.exitCode !== 0) throw new Error("Socket inspection unavailable");
  const sockets = windows ? windowsSockets(result.stdout, filter === "listening") : posixSockets(result.stdout);
  return { sockets: sockets.slice(0, 200), totalCount: sockets.length, truncated: Boolean(result.truncated) || sockets.length > 200 };
}
export async function getServiceStatus(serviceName: string): Promise<ServiceStatusResult> {
  if (!/^[a-zA-Z0-9_.@-]{1,128}$/.test(serviceName)) throw new Error("Invalid service name");
  const windows = process.platform === "win32";
  const result = windows ? await executeShell(`(Get-Service -Name '${serviceName}').Status.ToString()`, { timeoutMs: 10000 })
    : await executeProgram("systemctl", ["is-active", "--", serviceName], { timeoutMs: 10000 });
  const value = result.stdout.trim().toLowerCase();
  const states: Record<string, ServiceStatusResult["status"]> = { running: "active", stopped: "inactive", active: "active", inactive: "inactive", failed: "failed", unknown: "not_found" };
  return { serviceName, status: states[value] ?? "unknown", details: result.exitCode === 0 ? value : "Service status not confirmed; it may be inactive, absent or inaccessible" };
}
