import type { PythonConfig } from "../python/types.js";
import { PYTHON_TIMEOUT_DEFAULT_MS, TOOL_TIMEOUT_MAX_MS } from "./limits.js";
type Env = Readonly<Record<string, string | undefined>>;
export function parsePythonConfig(env: Env, requireDocker: boolean): PythonConfig {
  const enabled = choice(env, "VIPER_PYTHON_ENABLED", ["true", "false"] as const, "true") === "true";
  const selected = choice(env, "VIPER_PYTHON_BACKEND", ["auto", "native", "docker"] as const, "auto");
  const backend = selected === "auto" ? (requireDocker ? "docker" : "native") : selected;
  if (requireDocker && backend !== "docker") throw new Error("Mandatory Docker requires VIPER_PYTHON_BACKEND=docker");
  const image = env.VIPER_PYTHON_IMAGE?.trim() || "python:3.13-slim";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,255}$/.test(image)) throw new Error("Invalid VIPER_PYTHON_IMAGE");
  return { enabled, backend, image, installPolicy: choice(env, "VIPER_PYTHON_INSTALL_POLICY", ["auto", "approval", "disabled"] as const, "auto"),
    maxKernels: number(env, "VIPER_PYTHON_MAX_KERNELS", 4, 1, 16), idleMs: number(env, "VIPER_PYTHON_IDLE_MS", 600000, 10000, 3600000),
    timeoutMs: number(env, "VIPER_PYTHON_TIMEOUT_MS", PYTHON_TIMEOUT_DEFAULT_MS, 1000, TOOL_TIMEOUT_MAX_MS),
    maxOutputBytes: number(env, "VIPER_PYTHON_OUTPUT_BYTES", 16384, 1024, 49152), memoryMb: number(env, "VIPER_PYTHON_MEMORY_MB", 2048, 256, 16384) };
}
function choice<T extends string>(env: Env, name: string, values: readonly T[], fallback: T): T {
  const raw = env[name]?.trim() || fallback; const found = values.find(value => value === raw);
  if (found === undefined) throw new Error(`Invalid ${name}`); return found;
}
function number(env: Env, name: string, fallback: number, min: number, max: number) {
  const raw = env[name]?.trim() || String(fallback); const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}
