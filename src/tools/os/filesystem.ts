import fs from "node:fs/promises";
import path from "node:path";
import { normalizeOsPath } from "./paths.js";
import type {
  DirectoryItem,
  DirectoryListOptions,
  DirectoryListResult,
  FileEditOptions,
  FileEditResult,
  FileReadOptions,
  FileReadResult,
  FileWriteOptions,
  FileWriteResult,
  GrepMatch,
  GrepOptions,
  GrepResult,
} from "./types.js";

const DEFAULT_READ_MAX_BYTES = 512 * 1024; // 512 KB per read

export async function readFileChunk(options: FileReadOptions): Promise<FileReadResult> {
  const resolvedPath = normalizeOsPath(options.path);
  const maxBytes = options.maxBytes ?? DEFAULT_READ_MAX_BYTES;

  const stat = await fs.stat(resolvedPath);
  const rawContent = await fs.readFile(resolvedPath, "utf-8");
  const lines = rawContent.split(/\r?\n/);
  const totalLines = lines.length;

  const startLine = Math.max(1, options.startLine ?? 1);
  const endLine = Math.min(totalLines, options.endLine ?? totalLines);

  const selectedLines = lines.slice(startLine - 1, endLine);
  let content = selectedLines.join("\n");
  let truncated = false;

  if (Buffer.byteLength(content, "utf-8") > maxBytes) {
    content = Buffer.from(content, "utf-8").subarray(0, maxBytes).toString("utf-8");
    truncated = true;
  }

  return {
    path: resolvedPath,
    content,
    totalLines,
    startLine,
    endLine,
    truncated,
    sizeBytes: stat.size,
  };
}

export async function writeFileAtomic(options: FileWriteOptions): Promise<FileWriteResult> {
  const resolvedPath = normalizeOsPath(options.path);
  const parentDir = path.dirname(resolvedPath);
  await fs.mkdir(parentDir, { recursive: true });

  let exists = false;
  try {
    await fs.access(resolvedPath);
    exists = true;
  } catch {
    exists = false;
  }

  if (exists && !options.overwrite) {
    throw new Error(`File already exists at ${resolvedPath}. Set overwrite: true to replace it.`);
  }

  await fs.writeFile(resolvedPath, options.content, "utf-8");
  const bytesWritten = Buffer.byteLength(options.content, "utf-8");

  return {
    path: resolvedPath,
    bytesWritten,
    created: !exists,
    overwritten: exists && Boolean(options.overwrite),
  };
}

export async function editFilePrecision(options: FileEditOptions): Promise<FileEditResult> {
  const resolvedPath = normalizeOsPath(options.path);
  const rawContent = await fs.readFile(resolvedPath, "utf-8");

  // Normalize CRLF to LF for consistent matching
  const normalizedTarget = options.target.replace(/\r\n/g, "\n");
  const isCrlf = rawContent.includes("\r\n");
  const normalizedContent = rawContent.replace(/\r\n/g, "\n");

  if (!normalizedContent.includes(normalizedTarget)) {
    throw new Error(`Target string not found in ${resolvedPath}. Make sure whitespace and indentation match exactly.`);
  }

  // Count occurrences
  const count = normalizedContent.split(normalizedTarget).length - 1;
  const replacedContent = normalizedContent.replaceAll(
    normalizedTarget,
    options.replacement.replace(/\r\n/g, "\n"),
  );

  const finalContent = isCrlf ? replacedContent.replace(/\n/g, "\r\n") : replacedContent;
  await fs.writeFile(resolvedPath, finalContent, "utf-8");

  const diffSummary = `Replaced ${count} occurrence(s) in ${path.basename(resolvedPath)}`;

  return {
    path: resolvedPath,
    replacementsCount: count,
    diffSummary,
  };
}

export async function listDirectory(options: DirectoryListOptions): Promise<DirectoryListResult> {
  const resolvedPath = normalizeOsPath(options.path);
  const limit = options.limit ?? 1000;
  const maxDepth = options.maxDepth ?? (options.recursive ? 5 : 1);

  const items: DirectoryItem[] = [];
  let truncated = false;

  async function scan(currentDir: string, currentDepth: number) {
    if (items.length >= limit) {
      truncated = true;
      return;
    }

    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (items.length >= limit) {
        truncated = true;
        break;
      }

      const fullPath = path.join(currentDir, entry.name);
      let sizeBytes = 0;
      let modifiedAt = new Date(0).toISOString();

      try {
        const stat = await fs.stat(fullPath);
        sizeBytes = stat.size;
        modifiedAt = stat.mtime.toISOString();
      } catch {
        // Ignore stat errors (broken symlinks, permissions)
      }

      const isDir = entry.isDirectory();
      items.push({
        name: entry.name,
        path: fullPath,
        isDirectory: isDir,
        isFile: entry.isFile(),
        sizeBytes,
        modifiedAt,
      });

      if (isDir && options.recursive && currentDepth < maxDepth) {
        await scan(fullPath, currentDepth + 1);
      }
    }
  }

  await scan(resolvedPath, 1);

  return {
    path: resolvedPath,
    items,
    totalCount: items.length,
    truncated,
  };
}

export async function grepFiles(options: GrepOptions): Promise<GrepResult> {
  const resolvedPath = normalizeOsPath(options.path);
  const limit = options.limit ?? 200;
  const matches: GrepMatch[] = [];
  let truncated = false;

  const flags = options.caseSensitive ? "g" : "gi";
  let regex: RegExp;
  try {
    regex = options.isRegex
      ? new RegExp(options.pattern, flags)
      : new RegExp(options.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
  } catch (error) {
    throw new Error(`Invalid grep pattern: ${(error as Error).message}`);
  }

  async function searchFile(filePath: string) {
    if (matches.length >= limit) {
      truncated = true;
      return;
    }

    try {
      const content = await fs.readFile(filePath, "utf-8");
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i] ?? "";
        if (regex.test(lineText)) {
          matches.push({
            file: filePath,
            line: i + 1,
            text: lineText.trim(),
          });
          if (matches.length >= limit) {
            truncated = true;
            return;
          }
        }
      }
    } catch {
      // Binary file or permission issue; skip
    }
  }

  const stat = await fs.stat(resolvedPath);
  if (stat.isFile()) {
    await searchFile(resolvedPath);
  } else if (stat.isDirectory()) {
    const dirResult = await listDirectory({
      path: resolvedPath,
      recursive: options.recursive ?? true,
      maxDepth: 6,
      limit: 1000,
    });

    for (const item of dirResult.items) {
      if (item.isFile) {
        if (options.filePattern && !item.name.includes(options.filePattern)) {
          continue;
        }
        await searchFile(item.path);
        if (truncated) break;
      }
    }
  }

  return {
    pattern: options.pattern,
    matches,
    totalMatches: matches.length,
    truncated,
  };
}
