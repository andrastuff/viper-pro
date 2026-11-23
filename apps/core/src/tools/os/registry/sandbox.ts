import { z } from "zod";
import { define, location } from "./definition.js";
import { TOOL_TIMEOUT_MAX_MS } from "../../../config/limits.js";
import { getAdaptiveSandbox } from "../../../sandbox/index.js";

export const sandboxTools = [
  define(
    "sandbox_info",
    "Inspect adaptive sandbox capabilities: detects whether Docker daemon is active, current execution engine (docker vs native bounded), workspace containment root, and resource limits.",
    {},
    true,
    async () => {
      const runner = getAdaptiveSandbox();
      return runner.getStatus();
    },
  ),

  define(
    "sandbox_exec",
    "Run approved commands with Docker isolation when available. Auto may fall back to native host execution, which is NOT OS-isolated. Use preferEngine=docker when isolation is required; it fails closed if unavailable.",
    {
      command: z.string().min(1).max(8192).describe("Command to execute inside sandbox"),
      cwd: location.optional().describe("Working directory relative to workspace root"),
      timeoutMs: z.number().int().min(1000).max(TOOL_TIMEOUT_MAX_MS).optional().describe("Execution timeout in milliseconds (default 60000)"),
      preferEngine: z.enum(["auto", "docker", "native"]).optional().describe("Preferred engine ('auto' defaults to Docker if active, else Native fallback)"),
    },
    false,
    async (args, signal) => {
      const runner = getAdaptiveSandbox();
      return runner.execute({
        command: args.command,
        cwd: args.cwd,
        timeoutMs: args.timeoutMs,
        preferEngine: args.preferEngine,
        signal,
      });
    },
  ),
];
