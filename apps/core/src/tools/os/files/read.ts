import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { normalizeOsPath } from "../paths.js";
import type { FileReadOptions, FileReadResult } from "../types.js";

export const SCAN_BYTES = 2097152;

export function utf8Prefix(text: string, maximum: number) {
  const bytes = Buffer.from(text);
  if (bytes.length <= maximum) return text;
  let end = maximum;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

export async function boundedRead(file: string) {
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Expected a regular file");
    const bytes = Buffer.alloc(Math.min(stat.size, SCAN_BYTES));
    let offset = 0;
    while (offset < bytes.length) {
      const read = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!read.bytesRead) break;
      offset += read.bytesRead;
    }
    return { bytes: bytes.subarray(0, offset), size: stat.size, partial: stat.size > offset };
  } finally {
    await handle.close();
  }
}

function formatChunk(bytes: Buffer, size: number, start: number, end: number, maximum: number, numbered: boolean) {
  const lines = size === 0 ? [] : bytes.toString("utf8").split(/\r?\n/);
  const slice = lines.slice(start - 1, end);
  const formatted = numbered ? slice.map((line, i) => `${start + i}| ${line}`).join("\n") : slice.join("\n");
  const content = utf8Prefix(formatted, maximum);
  const lineCount = content ? content.split("\n").length : 0;
  return { content, endLine: lineCount ? start + lineCount - 1 : start - 1, totalLines: lines.length, truncated: content !== formatted };
}

export async function readFileChunk(options: FileReadOptions): Promise<FileReadResult> {
  const file = normalizeOsPath(options.path);
  const maximum = options.maxBytes ?? 16384;
  const start = options.startLine ?? 1;
  const end = options.endLine ?? Number.MAX_SAFE_INTEGER;
  readLimits(maximum, start, end);
  const source = await boundedRead(file);
  const chunk = formatChunk(source.bytes, source.size, start, end, maximum, options.lineNumbers ?? true);
  return {
    path: file, content: chunk.content, sizeBytes: source.size, startLine: start, endLine: chunk.endLine,
    totalLines: source.partial ? null : chunk.totalLines, truncated: source.partial || chunk.truncated,
    ...(source.partial ? {} : { sha256: createHash("sha256").update(source.bytes).digest("hex") }),
  };
}

function readLimits(maximum: number, start: number, end: number) {
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > 65536) throw new Error("Invalid read limit");
  if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(end) || end < start) throw new Error("Invalid line range");
}
