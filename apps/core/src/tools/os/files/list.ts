import fs from "node:fs/promises";
import path from "node:path";
import { normalizeOsPath } from "../paths.js";
import type { DirectoryItem, DirectoryListOptions } from "../types.js";
interface Scan { items: DirectoryItem[]; queue: { directory: string; depth: number }[]; truncated: boolean }
export async function listDirectory(options: DirectoryListOptions) {
  const root = normalizeOsPath(options.path); const limit = options.limit ?? 100; const depth = options.maxDepth ?? (options.recursive ? 5 : 1); limits(limit, depth);
  if (!(await fs.stat(root)).isDirectory()) throw new Error("Expected a directory");
  const state: Scan = { items: [], queue: [{ directory: root, depth: 1 }], truncated: false };
  while (state.queue.length && state.items.length < limit) await scan(state, options, depth, limit);
  return { path: root, items: state.items, totalCount: state.items.length, truncated: state.truncated || state.queue.length > 0 };
}
function limits(limit: number, depth: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error("Invalid listing limit");
  if (!Number.isInteger(depth) || depth < 1 || depth > 10) throw new Error("Invalid directory depth");
}
async function scan(state: Scan, options: DirectoryListOptions, depth: number, limit: number) {
  const current = state.queue.shift()!; const entries = await fs.readdir(current.directory, { withFileTypes: true });
  for (const entry of entries) {
    if (state.items.length >= limit) { state.truncated = true; break; }
    if (entry.isSymbolicLink()) continue;
    const file = path.join(current.directory, entry.name); const stat = await fs.stat(file).catch(() => undefined);
    if (!stat) { state.truncated = true; continue; }
    state.items.push({ name: entry.name, path: file, isDirectory: entry.isDirectory(), isFile: entry.isFile(), sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() });
    if (entry.isDirectory() && options.recursive) descend(state, file, current.depth, depth);
  }
}
function descend(state: Scan, file: string, currentDepth: number, maximum: number) {
  if (currentDepth < maximum) state.queue.push({ directory: file, depth: currentDepth + 1 }); else state.truncated = true;
}
