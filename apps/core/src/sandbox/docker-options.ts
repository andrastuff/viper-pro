import path from "node:path";
import fs from "node:fs/promises";
import type { SandboxExecutionOptions } from "./types.js";
import { workspacePath } from "../tools/os/workspace.js";
export async function dockerOptions(root: string, name: string, options: SandboxExecutionOptions) {
  const config = options.dockerConfig ?? {};
  const { image, memory, cpu, pids } = resources(config);
  const canonical = await fs.realpath(root);
  const cwd = await workspacePath(canonical, options.cwd ?? "."); const relative = path.relative(canonical, cwd).replace(/\\/g, "/");
  const args = ["run", "--rm", "--pull=never", "--name", name, "--memory=" + memory, "--cpus=" + cpu, "--pids-limit=" + pids,
    "--cap-drop=ALL", "--security-opt=no-new-privileges", "--network=" + (config.networkMode ?? "none"),
    "-v", canonical.replace(/\\/g, "/") + ":/workspace", "-w", "/workspace" + (relative ? "/" + relative : "")];
  if (config.readOnlyRootFs !== false) args.push("--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m");
  return [...args, ...environment(options.env), image, "sh", "-c", options.command];
}
function resources(config: NonNullable<SandboxExecutionOptions["dockerConfig"]>) {
  const image = config.image || "node:22-alpine", memory = config.memoryLimit || "2g", cpu = config.cpuLimit || "2.0", pids = config.pidsLimit ?? 100;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,255}$/.test(image)) throw new Error("Invalid sandbox image");
  validateResources(memory, cpu);
  validatePids(pids);
  return { image, memory, cpu, pids };
}
function validateResources(memory: string, cpu: string) {
  if (!/^[1-9]\d*[kmg]$/i.test(memory)) throw new Error("Invalid sandbox memory limit");
  if (!/^\d+(\.\d+)?$/.test(cpu) || Number(cpu) <= 0 || Number(cpu) > 64) throw new Error("Invalid sandbox CPU limit");
}
function validatePids(pids: number) {
  if (!Number.isSafeInteger(pids) || pids < 1 || pids > 1024) throw new Error("Invalid PID limit");
}
function environment(env: Record<string, string> = {}) {
  return Object.entries(env).flatMap(([key, value]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error("Invalid environment name"); return ["-e", key + "=" + value];
  });
}
