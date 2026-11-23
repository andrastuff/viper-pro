import type { NetStatSocket, ServiceStatusResult } from "./types.js";
function endpoint(value: string) {
  const index = value.lastIndexOf(":"); return { localAddress: value.slice(0, index), localPort: Number.parseInt(value.slice(index + 1), 10) || 0 };
}
export function windowsSockets(text: string, listening: boolean): NetStatSocket[] {
  return text.split(/\r?\n/).flatMap(line => {
    const parts = line.trim().split(/\s+/); const protocol = parts[0];
    if (protocol !== "TCP" && protocol !== "UDP") return [];
    if (listening && protocol === "TCP" && parts[3] !== "LISTENING") return [];
    const state = protocol === "TCP" ? parts[3] : "UNCONN";
    return [{ protocol, ...endpoint(parts[1] ?? ""), state, pid: Number(parts[protocol === "TCP" ? 4 : 3]) || 0 }];
  });
}
export function posixSockets(text: string): NetStatSocket[] {
  return text.trim().split(/\r?\n/).filter(Boolean).map(line => {
    const parts = line.trim().split(/\s+/); return { protocol: parts[0] ?? "", state: parts[1] ?? "", ...endpoint(parts[4] ?? "") };
  });
}
export function darwinSockets(text: string, listening: boolean): NetStatSocket[] {
  return text.trim().split(/\r?\n/).flatMap(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("COMMAND") || trimmed.startsWith("Active Internet") || trimmed.startsWith("Proto")) return [];
    const parts = trimmed.split(/\s+/);
    const protoIdx = parts.findIndex(p => p === "TCP" || p === "UDP");
    if (protoIdx >= 0) return parseDarwinLsof(parts, protoIdx, listening);
    if (parts[0]?.startsWith("tcp") || parts[0]?.startsWith("udp")) return parseDarwinNetstat(parts, listening);
    return [];
  });
}
function parseEndpoint(name: string) {
  const localPart = name.split("->")[0] ?? "";
  const colonIdx = localPart.lastIndexOf(":");
  if (colonIdx < 0) return null;
  return { localAddress: localPart.slice(0, colonIdx) || "*", localPort: Number.parseInt(localPart.slice(colonIdx + 1), 10) || 0 };
}
function darwinLsofState(raw: string, isTcp: boolean, isListen: boolean): string {
  if (raw) return raw;
  if (!isTcp) return "UNCONN";
  return isListen ? "LISTEN" : "ESTABLISHED";
}
function parseDarwinLsof(parts: string[], protoIdx: number, listening: boolean): NetStatSocket[] {
  const protocol = parts[protoIdx] ?? "";
  const name = parts[protoIdx + 1] ?? "";
  const rawState = (parts[protoIdx + 2] ?? "").replace(/[()]/g, "");
  const isListen = rawState.includes("LISTEN") || name.startsWith("*:");
  if (listening && protocol === "TCP" && !isListen) return [];
  const ep = parseEndpoint(name);
  if (!ep) return [];
  const state = darwinLsofState(rawState, protocol === "TCP", isListen);
  const pid = Number(parts[1]) || undefined;
  return [{ protocol, localAddress: ep.localAddress, localPort: ep.localPort, state, pid, processName: parts[0] }];
}
function parseBsdEndpoint(local: string) {
  const dotIdx = local.lastIndexOf(".");
  if (dotIdx < 0) return null;
  return { localAddress: local.slice(0, dotIdx), localPort: Number(local.slice(dotIdx + 1)) || 0 };
}
function parseDarwinNetstat(parts: string[], listening: boolean): NetStatSocket[] {
  const isTcp = parts[0]?.toUpperCase().startsWith("TCP") === true;
  const ep = parseBsdEndpoint(parts[3] ?? "");
  if (!ep) return [];
  const state = parts[5] ?? (isTcp ? "UNKNOWN" : "UNCONN");
  if (listening && isTcp && state !== "LISTEN") return [];
  return [{ protocol: isTcp ? "TCP" : "UDP", localAddress: ep.localAddress, localPort: ep.localPort, state }];
}
export function parseDarwinService(serviceName: string, exitCode: number, stdout: string): ServiceStatusResult {
  if (exitCode !== 0) return { serviceName, status: "not_found", details: "Service not found or not loaded in launchctl" };
  const hasPid = stdout.includes('"PID" =') || /^\s*\d+\s+/.test(stdout.trim());
  return { serviceName, status: hasPid ? "active" : "inactive", details: hasPid ? "Service is running in launchd" : "Service is loaded in launchd (idle/inactive)" };
}
export function diskLines(text: string) {
  return text.trim().split(/\r?\n/).slice(1).map(line => {
    const parts = line.trim().split(/\s+/); return { filesystem: parts[0] ?? "", size: parts[1] ?? "", used: parts[2] ?? "",
      available: parts[3] ?? "", usePercent: parts[4] ?? "", mountedOn: parts[5] ?? "" };
  });
}
export function windowsDisks(text: string) {
  const parsed: unknown = JSON.parse(text || "[]");
  return (Array.isArray(parsed) ? parsed : [parsed]).map((row: { Name: string; Used?: number; Free?: number }) => {
    const used = row.Used ?? 0, free = row.Free ?? 0; const total = used + free;
    const gb = (value: number) => (value / 1073741824).toFixed(1) + " GB";
    return { filesystem: row.Name + ":", mountedOn: row.Name + ":\\", size: gb(total), used: gb(used), available: gb(free), usePercent: total ? Math.round(used / total * 100) + "%" : "0%" };
  });
}
