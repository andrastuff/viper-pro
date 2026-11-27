import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { utf8Prefix } from "../tools/os/files/read.js";

export const MAX_MCP_RESULT_BYTES = 12_288;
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

/**
 * Caps MCP tool JSON payloads to MAX_MCP_RESULT_BYTES, keeping head+tail and saving full output to workspace temp when available.
 */
export async function boundMcpResult(
  result: Record<string, unknown>,
  workspaceRoot?: string,
  limitBytes = MAX_MCP_RESULT_BYTES,
): Promise<Record<string, unknown>> {
  const text = JSON.stringify(result);
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (totalBytes <= limitBytes) return result;
  const partialText = buildHeadTail(text, totalBytes);
  const fullOutputPath = workspaceRoot ? await saveOverflowFile(workspaceRoot, result, text) : undefined;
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
