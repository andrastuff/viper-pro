import os from "node:os";
import { executeShell } from "./shell.js";
export interface ProcessQuery { readonly name?: string | undefined; readonly pid?: number | undefined; readonly limit?: number | undefined }
export interface ProcessRow { readonly pid: number; readonly parentPid: number; readonly name: string; readonly memoryBytes: number | null; readonly startedAt: string | null; readonly state: string }
function windowsCommand(query: ProcessQuery) {
  const data = Buffer.from(JSON.stringify(query)).toString("base64");
  return `$q=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}'))|ConvertFrom-Json;
    $found=@(Get-CimInstance Win32_Process|Where-Object {(-not $q.pid -or $_.ProcessId -eq $q.pid) -and
    (-not $q.name -or $_.Name.IndexOf([string]$q.name,[StringComparison]::OrdinalIgnoreCase) -ge 0)}|Sort-Object WorkingSetSize -Descending);
    [pscustomobject]@{matchedCount=$found.Count;items=@($found|Select-Object -First ${query.limit} ProcessId,ParentProcessId,Name,WorkingSetSize,
    @{N='StartedAt';E={if ($_.CreationDate) {$_.CreationDate.ToUniversalTime().ToString('o')}}})}|ConvertTo-Json -Depth 4 -Compress`;
}
export async function listProcesses(query: ProcessQuery = {}, signal?: AbortSignal) {
  const limit = query.limit ?? 25; validate(query, limit); const windows = process.platform === "win32";
  const cmd = windows ? windowsCommand({ ...query, limit })
    // `comm=` (name only, no header): macOS `command` returns full argv, ~225 KB, which always exceeded the 64 KB buffer and made the tool fail.
    : process.platform === "darwin" ? "ps -Ao pid=,ppid=,rss=,state=,comm="
    : "ps -eo pid=,ppid=,rss=,stat=,comm=";
  const result = await executeShell(cmd, {
    timeoutMs: 15000, maxBufferBytes: 65536, ...(signal ? { signal } : {}) });
  if (result.exitCode !== 0 || result.truncated) throw new Error("Process inspection unavailable or exceeds bounds; narrow the filter");
  const parsed = windows ? windowsRows(result.stdout) : filterPosix(result.stdout, query);
  return { platform: process.platform, totalMemoryBytes: os.totalmem(), freeMemoryBytes: os.freemem(), matchedCount: parsed.count,
    items: parsed.items.slice(0, limit), truncated: parsed.count > limit,
    warning: "High RAM or a missing parent does not prove a zombie. Windows has no POSIX zombie classification. Verify before terminating." };
}
function validate(query: ProcessQuery, limit: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid process limit");
  if (query.pid !== undefined && (!Number.isInteger(query.pid) || query.pid < 1)) throw new Error("Invalid PID");
  if (query.name !== undefined && (typeof query.name !== "string" || query.name.length > 128)) throw new Error("Invalid name filter");
}
function windowsRows(text: string) {
  const data = JSON.parse(text) as { items: Record<string, unknown>[]; matchedCount: number };
  return { count: data.matchedCount, items: data.items.map(row => ({ pid: Number(row.ProcessId), parentPid: Number(row.ParentProcessId), name: String(row.Name),
    memoryBytes: row.WorkingSetSize == null ? null : Number(row.WorkingSetSize), startedAt: typeof row.StartedAt === "string" ? row.StartedAt : null, state: "unknown" })) };
}
function filterPosix(text: string, query: ProcessQuery) {
  const rows = text.trim().split(/\r?\n/).flatMap(posixRow).filter(row =>
    (query.pid === undefined || row.pid === query.pid) && (!query.name || row.name.toLowerCase().includes(query.name.toLowerCase())));
  rows.sort((a, b) => (b.memoryBytes ?? 0) - (a.memoryBytes ?? 0)); return { items: rows, count: rows.length };
}
function posixRow(line: string): ProcessRow[] {
  const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line); if (!match) return [];
  return [{ pid: Number(match[1]), parentPid: Number(match[2]), memoryBytes: Number(match[3]) * 1024, state: match[4] ?? "unknown", name: match[5] ?? "unknown", startedAt: null }];
}
