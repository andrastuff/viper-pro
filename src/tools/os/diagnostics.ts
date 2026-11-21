import os from "node:os";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { detectOs } from "./detector.js";
import type { NetStatResult, NetStatSocket, ServiceStatusResult, SystemStatsResult } from "./types.js";

const execAsync = promisify(exec);

export async function getSystemStats(): Promise<SystemStatsResult> {
  const osInfo = await detectOs();
  const totalMemoryBytes = os.totalmem();
  const freeMemoryBytes = os.freemem();
  const usedMemoryBytes = totalMemoryBytes - freeMemoryBytes;
  const memoryUsagePercent = Math.round((usedMemoryBytes / totalMemoryBytes) * 100);

  const cpuCores = os.cpus().length;
  const cpuLoadAvg = os.loadavg();

  let diskStats: SystemStatsResult["diskStats"];

  if (osInfo.platform === "win32") {
    try {
      const { stdout } = await execAsync(
        'powershell.exe -NoProfile -Command "Get-PSDrive -PSProvider FileSystem | Select-Object Name, Used, Free | ConvertTo-Json"',
      );
      const parsed = JSON.parse(stdout);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      diskStats = items.map((drive: { Name: string; Used: number; Free: number }) => {
        const total = (drive.Used || 0) + (drive.Free || 0);
        const usedGb = ((drive.Used || 0) / (1024 ** 3)).toFixed(1);
        const freeGb = ((drive.Free || 0) / (1024 ** 3)).toFixed(1);
        const totalGb = (total / (1024 ** 3)).toFixed(1);
        const percent = total > 0 ? Math.round(((drive.Used || 0) / total) * 100) : 0;
        return {
          filesystem: `${drive.Name}:`,
          size: `${totalGb} GB`,
          used: `${usedGb} GB`,
          available: `${freeGb} GB`,
          usePercent: `${percent}%`,
          mountedOn: `${drive.Name}:\\`,
        };
      });
    } catch {
      // Disk query fallback
    }
  } else if (osInfo.platform === "linux") {
    try {
      const { stdout } = await execAsync("df -hP");
      const lines = stdout.trim().split("\n").slice(1);
      diskStats = lines.map((line) => {
        const parts = line.split(/\s+/);
        return {
          filesystem: parts[0] ?? "",
          size: parts[1] ?? "",
          used: parts[2] ?? "",
          available: parts[3] ?? "",
          usePercent: parts[4] ?? "",
          mountedOn: parts[5] ?? "",
        };
      });
    } catch {
      // df fallback
    }
  }

  return {
    platform: `${osInfo.platform} (${osInfo.distro || osInfo.release})`,
    cpuCores,
    cpuLoadAvg,
    totalMemoryBytes,
    freeMemoryBytes,
    memoryUsagePercent,
    diskStats,
  };
}

export async function getNetStat(filter: "listening" | "all" = "listening"): Promise<NetStatResult> {
  const osInfo = await detectOs();
  const sockets: NetStatSocket[] = [];

  if (osInfo.platform === "win32") {
    try {
      // Use netstat -ano on Windows
      const { stdout } = await execAsync("netstat -ano");
      const lines = stdout.split("\n");
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("TCP") && !trimmed.startsWith("UDP")) continue;
        const parts = trimmed.split(/\s+/);
        const protocol = parts[0] ?? "";
        const local = parts[1] ?? "";
        const state = protocol === "TCP" ? parts[3] ?? "" : "";
        const pidStr = protocol === "TCP" ? parts[4] : parts[3];
        const pid = Number.parseInt(pidStr ?? "0", 10);

        if (filter === "listening" && protocol === "TCP" && state !== "LISTENING") {
          continue;
        }

        const colonIdx = local.lastIndexOf(":");
        const localAddress = colonIdx > 0 ? local.substring(0, colonIdx) : local;
        const localPort = colonIdx > 0 ? Number.parseInt(local.substring(colonIdx + 1), 10) : 0;

        sockets.push({
          protocol,
          localAddress,
          localPort,
          state,
          pid: Number.isNaN(pid) ? undefined : pid,
        });
      }
    } catch {
      // Fallback
    }
  } else if (osInfo.platform === "linux") {
    try {
      // Use ss -tuln on Linux
      const cmd = filter === "listening" ? "ss -tuln" : "ss -tuan";
      const { stdout } = await execAsync(cmd);
      const lines = stdout.split("\n").slice(1);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parts = trimmed.split(/\s+/);
        const protocol = parts[0] ?? "";
        const state = parts[1] ?? "";
        const local = parts[4] ?? "";

        const colonIdx = local.lastIndexOf(":");
        const localAddress = colonIdx > 0 ? local.substring(0, colonIdx) : local;
        const localPort = colonIdx > 0 ? Number.parseInt(local.substring(colonIdx + 1), 10) : 0;

        sockets.push({
          protocol,
          localAddress,
          localPort,
          state,
        });
      }
    } catch {
      // Fallback
    }
  }

  return {
    sockets,
    totalCount: sockets.length,
  };
}

export async function getServiceStatus(serviceName: string): Promise<ServiceStatusResult> {
  const osInfo = await detectOs();
  const cleanName = serviceName.replace(/[^a-zA-Z0-9_\-.]/g, "");

  if (osInfo.platform === "win32") {
    try {
      const { stdout } = await execAsync(
        `powershell.exe -NoProfile -Command "Get-Service -Name '${cleanName}' | Select-Object Name, Status | ConvertTo-Json"`,
      );
      const parsed = JSON.parse(stdout);
      const statusText = String(parsed.Status || "").toLowerCase();
      let status: ServiceStatusResult["status"] = "unknown";
      if (statusText === "running" || statusText === "4") status = "active";
      else if (statusText === "stopped" || statusText === "1") status = "inactive";

      return {
        serviceName: cleanName,
        status,
        details: `Windows Service: ${parsed.Name} is ${parsed.Status}`,
      };
    } catch (error) {
      return {
        serviceName: cleanName,
        status: "not_found",
        details: `Service not found or inaccessible: ${(error as Error).message}`,
      };
    }
  } else if (osInfo.platform === "linux") {
    try {
      const { stdout } = await execAsync(`systemctl is-active ${cleanName}`);
      const trimmed = stdout.trim();
      let status: ServiceStatusResult["status"] = "unknown";
      if (trimmed === "active") status = "active";
      else if (trimmed === "inactive") status = "inactive";
      else if (trimmed === "failed") status = "failed";

      return {
        serviceName: cleanName,
        status,
        details: `Linux systemd service '${cleanName}' state: ${trimmed}`,
      };
    } catch (error) {
      return {
        serviceName: cleanName,
        status: "not_found",
        details: `Failed to query systemctl: ${(error as Error).message}`,
      };
    }
  }

  return {
    serviceName: cleanName,
    status: "unknown",
    details: `Unsupported platform: ${osInfo.platform}`,
  };
}
