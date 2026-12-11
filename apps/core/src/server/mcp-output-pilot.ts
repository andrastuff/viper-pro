import { posix } from "node:path";

const TOOLS = new Set(["os_grep", "os_directory_list", "os_file_read"]);
export const MCP_PREVIEW_PILOT_BYTES = 4_096;
export const MCP_PREVIEW_PILOT_DIR = ".viper/tmp/mcp-preview";

const FILE_READ_WINDOW_ARGS = ["startLine", "endLine", "startColumn", "symbol", "expectedSha256", "lineNumbers"];

function isOverflowPath(value: unknown) {
  if (typeof value !== "string") return false;
  const normalized = posix.normalize(value.replaceAll("\\", "/"));
  return /(?:^|\/)\.viper\/tmp\/(?:mcp-preview(?:\/|$)|mcp-output-)/i.test(normalized);
}

export function useMcpTextPreviewPilot(
  workspace: { id: string; kind: string } | undefined,
  toolName: string,
  args: Readonly<Record<string, unknown>>,
  workspaceId = process.env.VIPER_MCP_TEXT_PREVIEW_WORKSPACE_ID?.trim(),
): boolean {
  if (workspace?.kind !== "private" || workspace.id !== workspaceId || !TOOLS.has(toolName)) return false;
  if (isOverflowPath(args.path) || typeof args.maxBytes === "number") return false;
  return toolName !== "os_file_read" || FILE_READ_WINDOW_ARGS.every(key => args[key] === undefined);
}
