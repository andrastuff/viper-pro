import os from "node:os";
import path from "node:path";

/**
 * Cross-platform path normalizer:
 * - Expands tilde (~) to user home directory
 * - Handles Windows backslashes and drive letters (e.g. D:\Development\App)
 * - Normalizes POSIX paths for Linux
 * - Resolves relative paths against cwd
 */
export function normalizeOsPath(inputPath: string, cwd: string = process.cwd()): string {
  if (!inputPath || typeof inputPath !== "string") {
    throw new Error("Invalid path parameter: path must be a non-empty string");
  }

  let trimmed = inputPath.trim();
  if (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    trimmed = path.join(os.homedir(), trimmed.slice(1));
  }

  // If already absolute (Windows "C:\..." or POSIX "/...")
  if (path.isAbsolute(trimmed)) {
    return path.normalize(trimmed);
  }

  return path.normalize(path.resolve(cwd, trimmed));
}

/**
 * Checks if path traverses outside an optional allowed boundary
 */
export function isPathInside(childPath: string, parentDir: string): boolean {
  const relative = path.relative(parentDir, childPath);
  return !relative.startsWith("..") && !path.isAbsolute(relative);
}
