import type { NetStatSocket } from "./types.js";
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
