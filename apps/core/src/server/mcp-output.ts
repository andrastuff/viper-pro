import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { clipFileRead, type FileReadPage } from "../tools/os/files/read-page.js";
import { utf8Prefix } from "../tools/os/files/read-source.js";
import { MCP_PREVIEW_PILOT_BYTES } from "./mcp-output-pilot.js";
import { saveMcpPreviewArtifact } from "./mcp-output-pilot-store.js";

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

function isFileChunkResult(value: Record<string, unknown>): value is Record<string, unknown> & FileReadPage {
  return typeof value.content === "string" && typeof value.startLine === "number" && typeof value.endLine === "number";
}

function trimFileChunkResult(
  result: Record<string, unknown> & FileReadPage,
  totalBytes: number,
  limitBytes: number,
  fullOutputPath: string | undefined,
): Record<string, unknown> | undefined {
  let low = 1, high = Math.min(limitBytes, Buffer.byteLength(result.content) - 1);
  let best: Record<string, unknown> | undefined;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const page = clipFileRead(result, utf8Prefix(result.content, mid));
    if (!page) { low = mid + 1; continue; }
    const candidate = filePagePreview(result, page, totalBytes, fullOutputPath);
    if (Buffer.byteLength(JSON.stringify(candidate)) <= limitBytes) { best = candidate; low = mid + 1; }
    else high = mid - 1;
  }
  return best;
}

function filePagePreview(
  result: Record<string, unknown>, page: NonNullable<ReturnType<typeof clipFileRead>>,
  totalBytes: number, fullOutputPath: string | undefined,
) {
  const continuation = `Continue with nextRead and the same path (startLine=${page.nextStartLine}).`;
  const warning = typeof result.warning === "string" ? `${result.warning} ${continuation}` : continuation;
  return { ...result, ...page, totalBytes, ...(fullOutputPath ? { fullOutputPath } : {}), warning };
}

function boundPreview(text: string, limitBytes: number, fullOutputPath?: string, pilot = false): Record<string, unknown> {
  const bytes = Buffer.from(text, "utf8");
  const tools = pilot ? "os_grep or os_file_read startLine/endLine" : "os_file_read startLine/endLine";
  const hint = fullOutputPath
    ? `Full output saved at ${fullOutputPath} (inspect with ${tools}) or narrow your query.`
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
  pilot = false,
): Promise<Record<string, unknown>> {
  const text = JSON.stringify(result);
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (pilot && workspaceRoot && limitBytes > MCP_PREVIEW_PILOT_BYTES && totalBytes > MCP_PREVIEW_PILOT_BYTES) {
    const artifact = await saveMcpPreviewArtifact(workspaceRoot, result);
    if (artifact) return previewResult(result, text, totalBytes, MCP_PREVIEW_PILOT_BYTES, artifact, true);
  }
  if (totalBytes <= limitBytes) return result;
  const fullOutputPath = workspaceRoot ? await saveOverflowFile(workspaceRoot, result, text) : undefined;
  return previewResult(result, text, totalBytes, limitBytes, fullOutputPath);
}

function previewResult(result: Record<string, unknown>, text: string, totalBytes: number,
  limitBytes: number, fullOutputPath?: string, pilot = false): Record<string, unknown> {
  if (isFileChunkResult(result)) {
    const clean = trimFileChunkResult(result, totalBytes, limitBytes, fullOutputPath);
    if (clean) return clean;
  }
  return boundPreview(text, limitBytes, fullOutputPath, pilot);
}
