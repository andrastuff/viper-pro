import type { ShellExecOptions, ShellExecResult } from "../tools/os/types.js";
export interface PythonConfig {
  readonly enabled: boolean; readonly backend: "native" | "docker"; readonly installPolicy: "auto" | "approval" | "disabled";
  readonly image: string; readonly maxKernels: number; readonly idleMs: number; readonly timeoutMs: number;
  readonly maxOutputBytes: number; readonly memoryMb: number;
}
export interface EnvironmentManifest {
  readonly version: 1; readonly project: string; readonly generation: string; readonly revision: string;
  readonly backend: "native" | "docker"; readonly identity: string; readonly pythonVersion: string;
  readonly requested: readonly string[]; readonly resolved: readonly string[]; readonly createdAt: number;
}
export interface RuntimeIdentity { readonly fingerprint: string; readonly pythonVersion: string }
export interface ProcessCommand { readonly binary: string; readonly args: readonly string[]; readonly container?: string }
export type RunProgram = (binary: string, args: readonly string[], options?: ShellExecOptions) => Promise<ShellExecResult>;
export interface ExecuteInput {
  readonly project: string; readonly revision: string; readonly kernelId?: string | undefined;
  readonly code?: string | undefined; readonly file?: string | undefined; readonly expectedSha256?: string | undefined;
  readonly params?: Record<string, unknown> | undefined; readonly timeoutMs?: number | undefined;
  readonly keepKernel?: boolean | undefined;
}
