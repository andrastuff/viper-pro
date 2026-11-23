import os from "node:os";
import { detectOs } from "./detector.js";
import { executeProgram, executeShell } from "./shell.js";
import { darwinSockets, diskLines, matchLaunchdLabel, parseBrewServices, parseDarwinService, posixSockets, windowsDisks, windowsSockets } from "./diagnostic-parsers.js";
import type { NetStatResult, ServiceStatusResult, SystemStatsResult } from "./types.js";
import { listProcesses } from "./processes.js";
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
async function fetchWindowsSockets(listening: boolean) {
  const res = await executeProgram("netstat.exe", ["-ano"], { timeoutMs: 10000, maxBufferBytes: 65536 });
  if (res.exitCode !== 0) throw new Error("Socket inspection unavailable");
  return { sockets: windowsSockets(res.stdout, listening), truncated: Boolean(res.truncated) };
}
async function fetchDarwinSockets(listening: boolean) {
  const lsofArgs = ["-iTCP", ...(listening ? ["-sTCP:LISTEN"] : []), "-P", "-n"];
  let res = await executeProgram("lsof", lsofArgs, { timeoutMs: 10000, maxBufferBytes: 65536 });
  if (res.exitCode !== 0) res = await executeProgram("netstat", ["-an", "-f", "inet", "-f", "inet6"], { timeoutMs: 10000, maxBufferBytes: 65536 });
  if (res.exitCode !== 0) throw new Error("Socket inspection unavailable");
  return { sockets: darwinSockets(res.stdout, listening), truncated: Boolean(res.truncated) };
}
async function fetchLinuxSockets(listening: boolean) {
  const res = await executeProgram("ss", ["-H", listening ? "-lntu" : "-antu"], { timeoutMs: 10000, maxBufferBytes: 65536 });
  if (res.exitCode !== 0) throw new Error("Socket inspection unavailable");
  return { sockets: posixSockets(res.stdout), truncated: Boolean(res.truncated) };
}
export async function getNetStat(filter: "listening" | "all" = "listening", port?: number): Promise<NetStatResult> {
  validateSocketQuery(filter, port);
  const isListening = filter === "listening";
  const { sockets, truncated } = process.platform === "win32" ? await fetchWindowsSockets(isListening)
    : process.platform === "darwin" ? await fetchDarwinSockets(isListening)
    : await fetchLinuxSockets(isListening);
  const matching = port === undefined ? sockets : sockets.filter(socket => socket.localPort === port);
  const selected = matching.slice(0, 200);
  return { sockets: port === undefined ? selected : await namesForSockets(selected), totalCount: matching.length, truncated: truncated || matching.length > 200 };
}
async function namesForSockets(sockets: NetStatResult["sockets"]) {
  const ids = [...new Set(sockets.flatMap(socket => socket.pid ? [socket.pid] : []))].slice(0, 8);
  const results = await Promise.all(ids.map(async pid => ({ pid, name: await listProcesses({ pid, limit: 1 }).then(value => value.items[0]?.name, () => undefined) })));
  return sockets.map(socket => { const name = results.find(row => row.pid === socket.pid)?.name;
    return name ? { ...socket, processName: name } : socket; });
}
function validateSocketQuery(filter: string, port?: number) {
  if (filter !== "listening" && filter !== "all") throw new Error("Invalid socket filter");
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error("Invalid port");
}
async function windowsService(serviceName: string) {
  const res = await executeShell(`(Get-Service -Name '${serviceName}').Status.ToString()`, { timeoutMs: 10000 });
  const val = res.stdout.trim().toLowerCase();
  const states: Record<string, ServiceStatusResult["status"]> = { running: "active", stopped: "inactive", active: "active", inactive: "inactive", failed: "failed", unknown: "not_found" };
  return { serviceName, status: states[val] ?? "unknown", details: res.exitCode === 0 ? val : "Service status not confirmed; it may be inactive, absent or inaccessible" };
}
async function linuxService(serviceName: string) {
  const res = await executeProgram("systemctl", ["is-active", "--", serviceName], { timeoutMs: 10000 });
  const val = res.stdout.trim().toLowerCase();
  const states: Record<string, ServiceStatusResult["status"]> = { running: "active", stopped: "inactive", active: "active", inactive: "inactive", failed: "failed", unknown: "not_found" };
  return { serviceName, status: states[val] ?? "unknown", details: res.exitCode === 0 ? val : "Service status not confirmed; it may be inactive, absent or inaccessible" };
}
export async function getServiceStatus(serviceName: string): Promise<ServiceStatusResult> {
  if (!/^[a-zA-Z0-9_.@-]{1,128}$/.test(serviceName)) throw new Error("Invalid service name");
  if (process.platform === "win32") return windowsService(serviceName);
  if (process.platform === "darwin") return darwinService(serviceName);
  return linuxService(serviceName);
}
/**
 * macOS: exact launchd label first (com.apple.Finder), then a short name ("nginx") resolved against loaded labels
 * (homebrew.mxcl.nginx), then Homebrew's own view. A resolved label is reported so the agent sees what was checked.
 */
async function darwinService(serviceName: string): Promise<ServiceStatusResult> {
  const exact = await executeProgram("launchctl", ["list", serviceName], { timeoutMs: 10000 });
  if (exact.exitCode === 0) return parseDarwinService(serviceName, exact.exitCode, exact.stdout);
  const all = await executeProgram("launchctl", ["list"], { timeoutMs: 10000, maxBufferBytes: 262144 });
  const label = all.exitCode === 0 ? matchLaunchdLabel(all.stdout, serviceName) : undefined;
  if (label) {
    const res = await executeProgram("launchctl", ["list", label], { timeoutMs: 10000 });
    const status = parseDarwinService(serviceName, res.exitCode, res.stdout);
    return { ...status, details: `${status.details} (launchd label: ${label})` };
  }
  const brew = await executeProgram("brew", ["services", "list"], { timeoutMs: 15000 }).catch(() => undefined);
  return (brew?.exitCode === 0 ? parseBrewServices(brew.stdout, serviceName) : undefined)
    ?? parseDarwinService(serviceName, exact.exitCode, exact.stdout);
}
