import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { utf8Prefix } from "../tools/os/files/read.js";

export const MAX_MCP_RESULT_BYTES = 12_288;
export const MAX_MCP_DISPLAY_CEILING_BYTES = 32_768;
const DEFAULT_FILE_READ_LIMIT_BYTES = 20_480;
const FILE_READ_JSON_HEADROOM = 4_096;
const PREVIEW_HEAD_BYTES = 3_072;
const PREVIEW_TAIL_BYTES = 7_168;
const MAX_OVERFLOW_FILES = 30;

function utf8Suffix(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start]! & 0xc0) === 0x80) start++;
  return buf.subarray(start).toString("utf8");
}

function buildHeadTail(text: string, totalBytes: number): string {
  const omitted = Math.max(1, totalBytes - PREVIEW_HEAD_BYTES - PREVIEW_TAIL_BYTES);
  const head = utf8Prefix(text, PREVIEW_HEAD_BYTES);
  const tail = utf8Suffix(text, PREVIEW_TAIL_BYTES);
  return `${head}\n[... ${omitted} bytes omitted ...]\n${tail}`;
}

async function pruneOverflowDir(dir: string): Promise<void> {
  const entries = (await fs.readdir(dir).catch(() => []))
    .filter(name => name.startsWith("mcp-output-") && name.endsWith(".txt"))
    .sort();
  if (entries.length <= MAX_OVERFLOW_FILES) return;
  const stale = entries.slice(0, entries.length - MAX_OVERFLOW_FILES);
  await Promise.all(stale.map(name => fs.unlink(path.join(dir, name)).catch(() => undefined)));
}

async function saveOverflowFile(workspaceRoot: string, value: Record<string, unknown>, rawText: string): Promise<string | undefined> {
  const relPath = `.viper/tmp/mcp-output-${Date.now()}-${randomUUID().slice(0, 8)}.txt`;
  const absPath = path.resolve(workspaceRoot, relPath);
  const dir = path.dirname(absPath);
  try {
    await fs.mkdir(dir, { recursive: true });
    let pretty = rawText;
    try { pretty = JSON.stringify(value, null, 2); } catch { /* fallback to compact rawText */ }
    await fs.writeFile(absPath, pretty, "utf8");
    void pruneOverflowDir(dir);
    return relPath;
  } catch {
    return undefined;
  }
}

/** Computes the effective MCP display limit from explicit maxBytes requests up to 32 KB. */
export function resolveMcpResultLimit(toolName?: string, args?: Readonly<Record<string, unknown>>): number {
  const requested = typeof args?.maxBytes === "number" && Number.isFinite(args.maxBytes) ? Math.trunc(args.maxBytes) : undefined;
  if (requested !== undefined) {
    return Math.min(MAX_MCP_DISPLAY_CEILING_BYTES, Math.max(MAX_MCP_RESULT_BYTES, requested + FILE_READ_JSON_HEADROOM));
  }
  if (toolName === "os_file_read") return DEFAULT_FILE_READ_LIMIT_BYTES;
  return MAX_MCP_RESULT_BYTES;
}

function isFileChunkResult(value: Record<string, unknown>): value is Record<string, unknown> & {
  content: string; startLine: number; endLine: number;
} {
  return typeof value.content === "string" && typeof value.startLine === "number" && typeof value.endLine === "number";
}

function trimFileChunkResult(
  result: Record<string, unknown> & { content: string; startLine: number; endLine: number },
  totalBytes: number,
  limitBytes: number,
  fullOutputPath: string | undefined,
): Record<string, unknown> | undefined {
  const lines = result.content.split("\n");
  if (lines.length === 0) return undefined;
  const build = (count: number) => {
    const actualCount = Math.max(0, Math.min(lines.length, count));
    const endLine = actualCount > 0 ? result.startLine + actualCount - 1 : result.startLine - 1;
    const nextStartLine = endLine + 1;
    const where = fullOutputPath ? ` or inspect full overflow at ${fullOutputPath}` : "";
    return {
      ...result,
      content: lines.slice(0, actualCount).join("\n"),
      endLine,
      nextStartLine,
      truncated: true,
      totalBytes,
      ...(fullOutputPath ? { fullOutputPath } : {}),
      warning: `Result exceeds ${limitBytes} byte display limit (last visible line: ${endLine}; call os_file_read with startLine=${nextStartLine}${where}).`,
    };
  };
  let low = 1, high = lines.length, best = 0;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (Buffer.byteLength(JSON.stringify(build(mid)), "utf8") <= limitBytes) { best = mid; low = mid + 1; }
    else high = mid - 1;
  }
  return best > 0 ? build(best) : undefined;
}

/**
 * Caps MCP tool JSON payloads to limitBytes (default 12 KB, up to 32 KB when maxBytes is requested),
 * trimming file-chunk results on clean line boundaries with nextStartLine when possible.
 */
export async function boundMcpResult(
  result: Record<string, unknown>,
  workspaceRoot?: string,
  limitBytes = MAX_MCP_RESULT_BYTES,
): Promise<Record<string, unknown>> {
  const text = JSON.stringify(result);
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (totalBytes <= limitBytes) return result;
  const fullOutputPath = workspaceRoot ? await saveOverflowFile(workspaceRoot, result, text) : undefined;
  if (isFileChunkResult(result)) {
    const clean = trimFileChunkResult(result, totalBytes, limitBytes, fullOutputPath);
    if (clean) return clean;
  }
  const partialText = buildHeadTail(text, totalBytes);
  const hint = fullOutputPath
    ? `Full output saved at ${fullOutputPath} (inspect with os_file_read startLine/endLine) or narrow your query.`
    : "Narrow the query; this is not a complete result.";
  return {
    truncated: true,
    totalBytes,
    partialText,
    ...(fullOutputPath ? { fullOutputPath } : {}),
    warning: `Result exceeds ${limitBytes} byte display limit. ${hint}`,
  };
}
