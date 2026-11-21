import { detectOs } from "./detector.js";
import { getNetStat, getServiceStatus, getSystemStats } from "./diagnostics.js";
import { editFilePrecision, grepFiles, listDirectory, readFileChunk, writeFileAtomic } from "./filesystem.js";
import { executeShell } from "./shell.js";
import type {
  DirectoryListOptions,
  FileEditOptions,
  FileReadOptions,
  FileWriteOptions,
  GrepOptions,
  ShellExecOptions,
} from "./types.js";

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations?: {
    readonly readOnlyHint?: boolean;
  };
}

export const OS_TOOLS_DEFINITIONS: readonly ToolDefinition[] = Object.freeze([
  {
    name: "os_info",
    description: "Detect the operating system environment (Linux/Ubuntu vs Windows 11), architecture, user privileges, and default shells.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "os_shell_exec",
    description: "Execute a shell command. Uses bash on Linux and PowerShell on Windows 11 with streaming output, exit code, and timeout protection.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The shell command to execute." },
        cwd: { type: "string", description: "Working directory for command execution." },
        timeoutMs: { type: "number", description: "Timeout in milliseconds (default: 60000)." },
      },
      required: ["command"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "os_file_read",
    description: "Read contents of a file with optional line-range chunking to prevent token bloat.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path to read." },
        startLine: { type: "number", description: "Starting line number (1-based, inclusive)." },
        endLine: { type: "number", description: "Ending line number (inclusive)." },
      },
      required: ["path"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "os_file_write",
    description: "Write content to a file atomically. Automatically creates missing parent directories.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Destination file path." },
        content: { type: "string", description: "Text content to write." },
        overwrite: { type: "boolean", description: "Whether to overwrite existing file (default: false)." },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "os_file_edit",
    description: "Perform precise character/line replacement in a file. Guarantees diff-safety.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path to modify." },
        target: { type: "string", description: "Exact string or block of lines to replace." },
        replacement: { type: "string", description: "Replacement string." },
      },
      required: ["path", "target", "replacement"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "os_directory_list",
    description: "List files and directories with sizes, modified timestamps, and directory indicators.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path to inspect." },
        recursive: { type: "boolean", description: "Whether to list subdirectories recursively (default: false)." },
        maxDepth: { type: "number", description: "Maximum recursion depth (default: 1)." },
      },
      required: ["path"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "os_grep",
    description: "Search for regex patterns or text strings across files in a directory.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Target directory or file path." },
        pattern: { type: "string", description: "String or regex pattern to search for." },
        isRegex: { type: "boolean", description: "Whether pattern is a regex." },
        caseSensitive: { type: "boolean", description: "Whether search is case-sensitive." },
        filePattern: { type: "string", description: "Filename filter (e.g. '.ts' or '.json')." },
      },
      required: ["path", "pattern"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "os_system_stats",
    description: "Retrieve real-time CPU utilization, RAM usage, and disk partition stats.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "os_net_stat",
    description: "Check open and listening network ports and sockets (via ss/netstat).",
    inputSchema: {
      type: "object",
      properties: {
        filter: { type: "string", enum: ["listening", "all"], description: "Socket filter (default: listening)." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "os_service_status",
    description: "Check server service or daemon status via systemd on Linux or Windows Service Manager.",
    inputSchema: {
      type: "object",
      properties: {
        serviceName: { type: "string", description: "Service name (e.g. 'nginx', 'postgresql', 'docker')." },
      },
      required: ["serviceName"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
]);

/**
 * Dispatches an OS tool call to its corresponding execution implementation
 */
export async function dispatchOsTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
  switch (toolName) {
    case "os_info":
      return await detectOs();

    case "os_shell_exec":
      return await executeShell(String(args.command ?? ""), args as unknown as ShellExecOptions);

    case "os_file_read":
      return await readFileChunk(args as unknown as FileReadOptions);

    case "os_file_write":
      return await writeFileAtomic(args as unknown as FileWriteOptions);

    case "os_file_edit":
      return await editFilePrecision(args as unknown as FileEditOptions);

    case "os_directory_list":
      return await listDirectory(args as unknown as DirectoryListOptions);

    case "os_grep":
      return await grepFiles(args as unknown as GrepOptions);

    case "os_system_stats":
      return await getSystemStats();

    case "os_net_stat":
      return await getNetStat((args.filter as "listening" | "all") ?? "listening");

    case "os_service_status":
      return await getServiceStatus(String(args.serviceName ?? ""));

    default:
      throw new Error(`Unknown OS tool: ${toolName}`);
  }
}

export * from "./detector.js";
export * from "./diagnostics.js";
export * from "./filesystem.js";
export * from "./paths.js";
export * from "./shell.js";
export * from "./types.js";
