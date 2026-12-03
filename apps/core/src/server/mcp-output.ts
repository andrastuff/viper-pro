import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const MAX_MCP_RESULT_BYTES = 12_288;
export const MAX_MCP_DISPLAY_CEILING_BYTES = 32_768;
const DEFAULT_FILE_READ_LIMIT_BYTES = 20_480;
const FILE_READ_JSON_HEADROOM = 4_096;
const PREVIEW_HEAD_BYTES = 3_072;
const PREVIEW_TAIL_BYTES = 7_168;
const MAX_OVERFLOW_FILES = 30;

function buildHeadTail(bytes: Buffer, previewBytes: number): string {
  let end = Math.floor(previewBytes * PREVIEW_HEAD_BYTES / (PREVIEW_HEAD_BYTES + PREVIEW_TAIL_BYTES));
  let start = bytes.length - (previewBytes - end);
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start++;
  const omitted = start - end;
  const head = bytes.subarray(0, end).toString("utf8");
  const tail = bytes.subarray(start).toString("utf8");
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

function boundPreview(text: string, limitBytes: number, fullOutputPath?: string): Record<string, unknown> {
  const bytes = Buffer.from(text, "utf8");
  const hint = fullOutputPath
    ? `Full output saved at ${fullOutputPath} (inspect with os_file_read startLine/endLine) or narrow your query.`
    : "Narrow the query; this is not a complete result.";
  const metadata = { truncated: true, totalBytes: bytes.length, ...(fullOutputPath ? { fullOutputPath } : {}),
    warning: `Result exceeds ${limitBytes} byte display limit. ${hint}` };
  const candidate = (previewBytes: number) => ({ ...metadata, partialText: buildHeadTail(bytes, previewBytes) });
  let low = 1;
  let high = Math.min(bytes.length - 1, PREVIEW_HEAD_BYTES + PREVIEW_TAIL_BYTES);
  const largest = candidate(high);
  if (Buffer.byteLength(JSON.stringify(largest)) <= limitBytes) return largest;
  let best = candidate(0);
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const next = candidate(middle);
    if (Buffer.byteLength(JSON.stringify(next)) <= limitBytes) { best = next; low = middle + 1; }
    else high = middle - 1;
  }
  return best;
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
  return boundPreview(text, limitBytes, fullOutputPath);
}
