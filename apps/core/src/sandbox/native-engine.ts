import { workspacePath } from "../tools/os/workspace.js";
import { normalizeOsPath } from "../tools/os/paths.js";
import { executeShell } from "../tools/os/shell.js";
import type { SandboxExecutionOptions, SandboxExecutionResult } from "./types.js";
/** Native fallback reuses the tested process runner; cwd containment is not OS isolation. */
export class NativeSandboxEngine {
  constructor(private readonly workspaceRoot: string) {}
  async execute(options: SandboxExecutionOptions): Promise<SandboxExecutionResult> {
    const cwd = options.unrestricted ? normalizeOsPath(options.cwd ?? ".", this.workspaceRoot) : await workspacePath(this.workspaceRoot, options.cwd ?? ".");
    const result = await executeShell(options.command, { ...options, cwd });
    return { ...result, engine: "native", cancelled: result.cancelled ?? false, sandboxed: false,
      warning: "Native host execution: cwd/output/time are bounded, but commands can access host resources. Not an OS security sandbox." };
  }
}
