import { createHash } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { normalizeOsPath } from "../paths.js";
import { DetailedToolError } from "../tool-error.js";
import type { FileReadOptions, FileReadResult } from "../types.js";
import { clipFileRead } from "./read-page.js";
import { boundedRead, utf8Prefix } from "./read-source.js";

export { SCAN_BYTES, boundedRead, utf8Prefix } from "./read-source.js";

function sliceFirstLine(lines: string[], column: number) {
  if (column === 1) return;
  const line = lines[0] ?? "";
  const index = column - 1;
  const unit = line.charCodeAt(index);
  if (index >= line.length || (unit >= 0xdc00 && unit <= 0xdfff)) throw new Error("startColumn must point to a character boundary in startLine");
  lines[0] = line.slice(index);
}

async function readRange(file: string, source: Awaited<ReturnType<typeof boundedRead>>, options: FileReadOptions) {
  if (options.symbol === undefined) return { startLine: options.startLine ?? 1, endLine: options.endLine ?? Number.MAX_SAFE_INTEGER };
  if (options.startLine !== undefined || options.endLine !== undefined || options.startColumn !== undefined) {
    throw new DetailedToolError("Invalid read range", "Specify a symbol or a line range.");
  }
  const { outlineSymbolRange } = await import("./outline.js");
  return outlineSymbolRange(file, source, options.symbol);
}

function fileLines(source: Awaited<ReturnType<typeof boundedRead>>) {
  if (source.size === 0) return [];
  const text = source.partial ? new StringDecoder("utf8").write(source.bytes) : source.bytes.toString("utf8");
  return text.split(/\r?\n/);
}

function fileHash(source: Awaited<ReturnType<typeof boundedRead>>, expectedSha256?: string) {
  const sha256 = source.partial ? undefined : createHash("sha256").update(source.bytes).digest("hex");
  if (expectedSha256 !== undefined && expectedSha256 !== sha256) {
    throw new DetailedToolError("File changed; expectedSha256 no longer matches",
      "Restart the read on the current file revision.");
  }
  return sha256;
}

async function prepareFileRead(file: string, options: FileReadOptions): Promise<FileReadResult> {
  const source = await boundedRead(file);
  const sha256 = fileHash(source, options.expectedSha256);
  const { startLine, endLine } = await readRange(file, source, options);
  const column = options.startColumn ?? 1;
  validateRange(startLine, endLine, column);
  const lines = fileLines(source);
  const slice = lines.slice(startLine - 1, endLine);
  sliceFirstLine(slice, column);
  const raw = options.lineNumbers === false;
  return {
    path: file, content: (raw ? slice : slice.map((line, i) => `${startLine + i}| ${line}`)).join("\n"),
    sizeBytes: source.size, startLine, endLine: startLine + slice.length - 1,
    totalLines: source.partial ? null : lines.length, truncated: source.partial,
    ...(source.partial ? { warning: "The file exceeds the 2 MiB scan limit. Only its initial prefix is available." } : {}),
    ...(sha256 === undefined ? {} : { sha256 }), ...(raw ? { lineNumbers: false } : {}),
    ...(column === 1 ? {} : { startColumn: column }),
  };
}

export async function readFileChunk(options: FileReadOptions): Promise<FileReadResult> {
  const maximum = options.maxBytes ?? 16384;
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > 65536) throw new Error("Invalid read limit");
  const page = await prepareFileRead(normalizeOsPath(options.path), options);
  const prefix = utf8Prefix(page.content, maximum);
  if (prefix === page.content) return page;
  const clipped = clipFileRead(page, prefix);
  if (!clipped) throw new Error("maxBytes is too small to return the first character. Increase maxBytes.");
  return { ...page, ...clipped };
}

function validateRange(start: number, end: number, column: number) {
  if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(end) || end < start) throw new Error("Invalid line range");
  if (!Number.isSafeInteger(column) || column < 1) throw new Error("Invalid startColumn");
}
