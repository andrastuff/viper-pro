import { z } from "zod";
import { define, location } from "./definition.js";
import { TOOL_TIMEOUT_MAX_MS } from "../../../config/limits.js";
import { detectOs } from "../detector.js";
import { executeShell } from "../shell.js";
import { getSystemStats, getNetStat, getServiceStatus } from "../diagnostics.js";
import { listProcesses } from "../processes.js";
import { hostLocalClock } from "../../../runtime/os-clock.js";
export const systemTools = [
  define("os_info", "Read host platform, shell, current local time and timezone. Use before platform-specific commands.", {}, true,
    async () => ({ ...await detectOs(), ...hostLocalClock() })),
  define("os_shell_exec", "Run an approved native host command with bounded output/time. Not a sandbox. Nonzero exit is an error; truncated output is partial. Make the command print every number you will report, including the grand total, not only its parts. Bare file dumps and unbounded recursive listings are blocked: use os_file_read, os_grep or os_directory_list. Python/pytest: use os_project_check or python_environment_info + python_execute unless the project has its own .venv.",
    { command: z.string().min(1).max(8192), cwd: location.optional(), timeoutMs: z.number().int().min(1).max(TOOL_TIMEOUT_MAX_MS).optional(),
      maxBufferBytes: z.number().int().min(128).max(65536).optional() }, false,
    (args, signal) => executeShell(args.command, { ...args, ...(signal ? { signal } : {}) })),
  define("os_system_stats", "Read CPU/memory diagnostics. Load average is not CPU utilization percentage.", {}, true, () => getSystemStats()),
  define("os_net_stat", "Read bounded host socket metadata; optionally filter a local port. PID/process name may be unavailable; truncated means results are incomplete. Never infer the application source path.",
    { filter: z.enum(["listening", "all"]).optional(), port: z.number().int().min(1).max(65535).optional() }, true,
    args => getNetStat(args.filter ?? "listening", args.port)),
  define("os_service_status", "Read the status of one service; no service modifications.", { serviceName: z.string().regex(/^[a-zA-Z0-9_.@-]{1,128}$/) }, true,
    args => getServiceStatus(args.serviceName)),
  define("os_process_list", "Inspect processes read-only, sorted by RAM. Filter name/PID; no command lines or environment. High RAM or a missing parent does not prove a zombie.",
    { name: z.string().max(128).optional(), pid: z.number().int().positive().optional(), limit: z.number().int().min(1).max(100).optional() }, true,
    (args, signal) => listProcesses(args, signal)),
];
