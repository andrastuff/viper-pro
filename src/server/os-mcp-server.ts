import http from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  checkDockerStatus,
  detectOs,
  editFilePrecision,
  executeInsideContainer,
  executeShell,
  getDockerLogs,
  getNetStat,
  getServiceStatus,
  getSystemStats,
  grepFiles,
  listDirectory,
  listDockerContainers,
  manageDockerCompose,
  readFileChunk,
  writeFileAtomic,
} from "../tools/os/index.js";

function formatError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: "text" as const, text: `Tool Error: ${message}` }],
  };
}

export function createOsMcpServerInstance(): McpServer {
  const server = new McpServer({
    name: "viper-pro-os-suite",
    version: "0.1.0",
  });

  // 1. os_info
  server.tool(
    "os_info",
    "Detect operating system environment (Linux/Ubuntu vs Windows 11), architecture, user privileges, and default shells.",
    {},
    async () => {
      try {
        const info = await detectOs();
        return { content: [{ type: "text", text: JSON.stringify(info, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 2. os_shell_exec
  server.tool(
    "os_shell_exec",
    "Execute shell commands. Uses bash on Linux and PowerShell on Windows 11 with streaming output, exit code, and timeout protection.",
    {
      command: z.string().describe("The shell command to execute."),
      cwd: z.string().optional().describe("Working directory for command execution."),
      timeoutMs: z.number().optional().describe("Timeout in milliseconds (default: 60000)."),
    },
    async ({ command, cwd, timeoutMs }) => {
      try {
        const result = await executeShell(command, { cwd, timeoutMs });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 3. os_file_read
  server.tool(
    "os_file_read",
    "Read contents of a file with optional line-range chunking to prevent token bloat.",
    {
      path: z.string().describe("File path to read."),
      startLine: z.number().optional().describe("Starting line number (1-based, inclusive)."),
      endLine: z.number().optional().describe("Ending line number (inclusive)."),
    },
    async ({ path, startLine, endLine }) => {
      try {
        const result = await readFileChunk({ path, startLine, endLine });
        return { content: [{ type: "text", text: result.content }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 4. os_file_write
  server.tool(
    "os_file_write",
    "Write content to a file atomically. Automatically creates missing parent directories.",
    {
      path: z.string().describe("Destination file path."),
      content: z.string().describe("Text content to write."),
      overwrite: z.boolean().optional().describe("Whether to overwrite existing file (default: false)."),
    },
    async ({ path, content, overwrite }) => {
      try {
        const result = await writeFileAtomic({ path, content, overwrite });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 5. os_file_edit
  server.tool(
    "os_file_edit",
    "Perform precise character/line replacement in a file. Guarantees diff-safety.",
    {
      path: z.string().describe("File path to modify."),
      target: z.string().describe("Exact string or block of lines to replace."),
      replacement: z.string().describe("Replacement string."),
    },
    async ({ path, target, replacement }) => {
      try {
        const result = await editFilePrecision({ path, target, replacement });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 6. os_directory_list
  server.tool(
    "os_directory_list",
    "List files and directories with sizes, modified timestamps, and directory indicators.",
    {
      path: z.string().describe("Directory path to inspect."),
      recursive: z.boolean().optional().describe("Whether to list subdirectories recursively (default: false)."),
      maxDepth: z.number().optional().describe("Maximum recursion depth (default: 1)."),
    },
    async ({ path, recursive, maxDepth }) => {
      try {
        const result = await listDirectory({ path, recursive, maxDepth });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 7. os_grep
  server.tool(
    "os_grep",
    "Search for regex patterns or text strings across files in a directory.",
    {
      path: z.string().describe("Target directory or file path."),
      pattern: z.string().describe("String or regex pattern to search for."),
      isRegex: z.boolean().optional().describe("Whether pattern is a regex."),
      caseSensitive: z.boolean().optional().describe("Whether search is case-sensitive."),
      filePattern: z.string().optional().describe("Filename filter (e.g. '.ts' or '.json')."),
    },
    async ({ path, pattern, isRegex, caseSensitive, filePattern }) => {
      try {
        const result = await grepFiles({ path, pattern, isRegex, caseSensitive, filePattern });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 8. os_system_stats
  server.tool(
    "os_system_stats",
    "Retrieve real-time CPU utilization, RAM usage, and disk partition stats.",
    {},
    async () => {
      try {
        const result = await getSystemStats();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 9. os_net_stat
  server.tool(
    "os_net_stat",
    "Check open and listening network ports and sockets (via ss/netstat).",
    {
      filter: z.enum(["listening", "all"]).optional().describe("Socket filter (default: listening)."),
    },
    async ({ filter }) => {
      try {
        const result = await getNetStat(filter ?? "listening");
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 10. os_service_status
  server.tool(
    "os_service_status",
    "Check server service or daemon status via systemd on Linux or Windows Service Manager.",
    {
      serviceName: z.string().describe("Service name (e.g. 'nginx', 'postgresql', 'docker', 'Spooler')."),
    },
    async ({ serviceName }) => {
      try {
        const result = await getServiceStatus(serviceName);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 11. os_docker_status
  server.tool(
    "os_docker_status",
    "Check if Docker CLI is installed and if the Docker daemon is active on this host.",
    {},
    async () => {
      try {
        const result = await checkDockerStatus();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 12. os_docker_ps
  server.tool(
    "os_docker_ps",
    "List Docker containers with structured metadata (ID, names, image, status, ports).",
    {
      all: z.boolean().optional().describe("Include stopped containers (default: false)."),
    },
    async ({ all }) => {
      try {
        const result = await listDockerContainers(all ?? false);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 13. os_docker_logs
  server.tool(
    "os_docker_logs",
    "Fetch stdout and stderr logs from a specific Docker container.",
    {
      container: z.string().describe("Container ID or name."),
      tail: z.number().optional().describe("Number of lines to tail (default: 100)."),
    },
    async ({ container, tail }) => {
      try {
        const result = await getDockerLogs({ container, tail });
        return { content: [{ type: "text", text: result.logs }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 14. os_docker_exec
  server.tool(
    "os_docker_exec",
    "Execute a command inside a running Docker container.",
    {
      container: z.string().describe("Container ID or name."),
      command: z.string().describe("Command string to execute inside the container."),
      user: z.string().optional().describe("Username or UID (e.g. 'root')."),
      workingDir: z.string().optional().describe("Working directory inside the container."),
    },
    async ({ container, command, user, workingDir }) => {
      try {
        const result = await executeInsideContainer({ container, command, user, workingDir });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 15. os_docker_compose
  server.tool(
    "os_docker_compose",
    "Manage Docker Compose services (up, down, restart, logs, ps, build).",
    {
      action: z.enum(["up", "down", "restart", "ps", "logs", "build"]).describe("Compose action to perform."),
      composeFile: z.string().optional().describe("Path to compose.yaml file."),
      cwd: z.string().optional().describe("Working directory containing compose file."),
      detached: z.boolean().optional().describe("Run in detached mode (for 'up', default: true)."),
    },
    async ({ action, composeFile, cwd, detached }) => {
      try {
        const result = await manageDockerCompose({ action, composeFile, cwd, detached });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  return server;
}

export interface OsMcpHttpServer {
  readonly url: string;
  readonly close: () => Promise<void>;
}

export async function startOsMcpHttpServer(port: number = 4401, host: string = "127.0.0.1"): Promise<OsMcpHttpServer> {
  const mcpServer = createOsMcpServerInstance();
  const transport = new StreamableHTTPServerTransport();
  await mcpServer.connect(transport);

  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
      await transport.handleRequest(req, res);
    } else {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.listen(port, host, () => resolve());
    httpServer.once("error", reject);
  });

  return {
    url: `http://${host}:${port}/mcp`,
    close: async () => {
      await transport.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}
