import { spawn } from "node:child_process";
import path from "node:path";
/** Only called with the PID of a child spawned by this runner, never a model-supplied PID. */
export function stopOwnedTree(pid: number, force = false): Promise<void> {
  if (!Number.isInteger(pid) || pid < 1) return Promise.resolve();
  if (process.platform !== "win32") {
    try { process.kill(-pid, force ? "SIGKILL" : "SIGTERM"); } catch { /* exited */ }
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const executable = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
    const killer = spawn(executable, ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => { killer.kill(); resolve(); }, 3000);
    const finish = () => { clearTimeout(timer); resolve(); };
    killer.once("error", finish); killer.once("close", finish);
  });
}
