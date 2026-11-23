import os from "node:os";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { shellEnvironment } from "./shell-environment.js";
import type { OsFingerprint } from "./types.js";
let cached: OsFingerprint | undefined;
export async function detectOs(forceRefresh = false): Promise<OsFingerprint> {
  if (cached && !forceRefresh) return { ...cached, uptimeSeconds: Math.floor(os.uptime()) };
  const platform = supported(os.platform()); const release = os.release();
  const details = platform === "win32" ? await windows(release) : platform === "darwin" ? await macos() : await unix(platform);
  cached = { platform, release, arch: os.arch(), hostname: os.hostname(), uptimeSeconds: Math.floor(os.uptime()),
    user: os.userInfo().username, isLinux: platform === "linux", isDarwin: platform === "darwin", ...details };
  return cached;
}
function supported(value: string): OsFingerprint["platform"] {
  return value === "win32" || value === "linux" || value === "darwin" ? value : "unknown";
}
async function probe(command: string, args: string[]) {
  return new Promise<boolean>(resolve => execFile(command, args, { timeout: 2000, windowsHide: true, env: shellEnvironment() }, error => resolve(!error)));
}
async function windows(release: string) {
  const pwsh = await probe("pwsh.exe", ["-NoProfile", "-Version"]);
  return { isWindows11: Number(release.split(".")[2]) >= 22000, isRootOrAdmin: await probe("fltmc.exe", []),
    defaultShell: pwsh ? "pwsh.exe" : "powershell.exe", availableShells: pwsh ? ["pwsh.exe", "powershell.exe", "cmd.exe"] : ["powershell.exe", "cmd.exe"] };
}
export function parseSwVers(stdout: string) {
  const values = new Map(stdout.split("\n").map(line => {
    const idx = line.indexOf(":"); return idx === -1 ? ["", ""] : [line.slice(0, idx).trim(), line.slice(idx + 1).trim()];
  }));
  return { distro: values.get("ProductName") ?? "macOS", distroVersion: values.get("ProductVersion") ?? os.release() };
}
async function macos() {
  const zsh = await fs.access("/bin/zsh").then(() => true, () => false);
  const bash = await fs.access("/bin/bash").then(() => true, () => false);
  const info = await new Promise<{ distro: string; distroVersion: string }>(resolve => {
    execFile("sw_vers", [], { timeout: 2000, windowsHide: true, env: shellEnvironment() }, (error, stdout) => {
      resolve(error || !stdout ? { distro: "macOS", distroVersion: os.release() } : parseSwVers(stdout));
    });
  });
  return { isWindows11: false, isRootOrAdmin: typeof process.getuid === "function" && process.getuid() === 0,
    defaultShell: zsh ? "/bin/zsh" : (bash ? "/bin/bash" : "/bin/sh"),
    availableShells: [...(zsh ? ["/bin/zsh"] : []), ...(bash ? ["/bin/bash"] : []), "/bin/sh"], ...info };
}
async function unix(platform: string) {
  const bash = await fs.access("/bin/bash").then(() => true, () => false);
  const info = platform === "linux" ? await distribution() : {};
  return { isWindows11: false, isRootOrAdmin: typeof process.getuid === "function" && process.getuid() === 0,
    defaultShell: bash ? "/bin/bash" : "/bin/sh", availableShells: bash ? ["/bin/bash", "/bin/sh"] : ["/bin/sh"], ...info };
}
async function distribution() {
  const text = await fs.readFile("/etc/os-release", "utf8").catch(() => "");
  const values = new Map(text.split("\n").map(line => { const index = line.indexOf("="); return [line.slice(0, index), line.slice(index + 1).replace(/^["']|["']$/g, "")]; }));
  return { distro: values.get("NAME") ?? "Linux", distroVersion: values.get("VERSION_ID") };
}
