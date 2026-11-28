import type { ChildProcess } from "node:child_process";
export type JobState = "running" | "succeeded" | "failed" | "cancelled" | "timed_out" | "lost";
export interface JobMeta {
  id: string; kind: "shell" | "python"; label: string; summary: string; cwd: string; state: JobState;
  pid?: number | undefined; exitCode?: number | null; signal?: string | null; error?: string; containerId?: string;
  startedAt: number; endedAt?: number; timeoutMs: number; project?: string; file?: string;
  stdoutBytes: number; stderrBytes: number; logTruncated: boolean;
}
export interface JobStartInput {
  kind: "shell" | "python";
  /** "agent" (default): LLM-driven run. "script": zero-token no-agent check via runNoAgentCheck. */
  mode?: "agent" | "script"; label?: string | undefined; command?: string | undefined; cwd?: string | undefined; timeoutMs?: number | undefined;
  project?: string | undefined; revision?: string | undefined; file?: string | undefined; expectedSha256?: string | undefined; args?: readonly string[] | undefined;
}
export interface JobSpec { binary: string; args: readonly string[]; summary: string; env: Record<string, string>;
  cleanup?: () => Promise<boolean>; containerId?: string; project?: string; file?: string }
export interface JobChild { readonly child: ChildProcess; readonly meta: JobMeta; readonly done: Promise<void>; stop(): Promise<boolean> }
