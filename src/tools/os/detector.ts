import os from "node:os";
import fs from "node:fs/promises";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { OsFingerprint } from "./types.js";

const execAsync = promisify(exec);

let cachedFingerprint: OsFingerprint | undefined;

export async function detectOs(forceRefresh: boolean = false): Promise<OsFingerprint> {
  if (cachedFingerprint !== undefined && !forceRefresh) {
    return cachedFingerprint;
  }

  const rawPlatform = os.platform();
  const platform = rawPlatform === "win32" || rawPlatform === "linux" || rawPlatform === "darwin"
    ? rawPlatform
    : "unknown";

  const release = os.release();
  const arch = os.arch();
  const hostname = os.hostname();
  const uptimeSeconds = Math.floor(os.uptime());
  const userInfo = os.userInfo();
  const user = userInfo.username || "unknown";

  let isWindows11 = false;
  let isLinux = platform === "linux";
  let distro: string | undefined;
  let distroVersion: string | undefined;
  let isRootOrAdmin = false;
  let defaultShell = "";
  const availableShells: string[] = [];

  if (platform === "win32") {
    // Windows 11 build number is >= 22000 (kernel release 10.0.22000+)
    const parts = release.split(".");
    const buildNumber = Number.parseInt(parts[2] ?? "0", 10);
    isWindows11 = buildNumber >= 22000;

    // Check powershell availability
    defaultShell = "powershell.exe";
    availableShells.push("powershell.exe", "cmd.exe");
    try {
      await execAsync("pwsh -v");
      availableShells.unshift("pwsh.exe");
      defaultShell = "pwsh.exe";
    } catch {
      // pwsh not installed, fallback to powershell.exe
    }

    // Windows admin check via fltmc
    try {
      await execAsync("fltmc");
      isRootOrAdmin = true;
    } catch {
      isRootOrAdmin = false;
    }
  } else if (platform === "linux") {
    defaultShell = "/bin/bash";
    availableShells.push("/bin/sh");
    try {
      await fs.access("/bin/bash");
      availableShells.unshift("/bin/bash");
    } catch {
      defaultShell = "/bin/sh";
    }

    // Read /etc/os-release on Linux (Ubuntu, Debian, etc.)
    try {
      const osReleaseContent = await fs.readFile("/etc/os-release", "utf-8");
      const lines = osReleaseContent.split("\n");
      for (const line of lines) {
        if (line.startsWith("NAME=")) {
          distro = line.replace(/^NAME=["']?|["']?$/g, "").trim();
        } else if (line.startsWith("VERSION_ID=")) {
          distroVersion = line.replace(/^VERSION_ID=["']?|["']?$/g, "").trim();
        }
      }
    } catch {
      distro = "Linux Generic";
    }

    isRootOrAdmin = typeof process.getuid === "function" ? process.getuid() === 0 : false;
  } else {
    defaultShell = "/bin/sh";
    availableShells.push("/bin/sh");
  }

  const result: OsFingerprint = {
    platform,
    release,
    arch,
    isWindows11,
    isLinux,
    distro,
    distroVersion,
    user,
    isRootOrAdmin,
    defaultShell,
    availableShells,
    hostname,
    uptimeSeconds,
  };

  cachedFingerprint = result;
  return result;
}
