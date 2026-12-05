import path from "node:path";
import { isTrackableCodeFile } from "../../runtime/supersede.js";

const STALE_DIRTY_MS = 30 * 60 * 1000;
const MAX_REPORTED_DIRTY = 3;

function canonical(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInside(parentDir: string, absFile: string): boolean {
  const rel = path.relative(path.resolve(parentDir), absFile);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Tracks unverified code edits by resolved path so subpackage os_project_check and status reporting stay accurate
 * without surfacing stale files from old sessions or non-code JSON/markdown artifacts.
 */
export class DirtyFileTracker {
  private revision = 0;
  private readonly files = new Map<string, { readonly abs: string; readonly at: number; readonly revision: number }>();

  /**
   * Age counts from the workspace's last edit, not the file's: during a long coding task every unverified file stays listed,
   * and only leftovers of a workspace idle for STALE_DIRTY_MS (an earlier session) expire.
   */
  recordModified(root: string | undefined, filePath: string, now = Date.now()): void {
    if (!root || !isTrackableCodeFile(filePath, root)) return;
    const abs = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(root, filePath);
    for (const [key, entry] of this.files) if (isInside(root, entry.abs)) this.files.set(key, { ...entry, at: now });
    this.files.set(canonical(abs), { abs, at: now, revision: ++this.revision });
  }

  private pruneExpired(now = Date.now()): void {
    for (const [key, entry] of this.files) {
      if (now - entry.at > STALE_DIRTY_MS) this.files.delete(key);
    }
  }

  listDirty(dir: string | undefined, now = Date.now()): string[] {
    if (!dir) return [];
    this.pruneExpired(now);
    const base = path.resolve(dir);
    const matches: string[] = [];
    for (const entry of this.files.values()) {
      if (isInside(base, entry.abs)) matches.push(path.relative(base, entry.abs).replace(/\\/g, "/"));
    }
    return matches;
  }

  verificationEntries(dir: string) {
    this.pruneExpired();
    return [...this.files.values()].filter(entry => isInside(dir, entry.abs));
  }

  clearVerifiedRevision(file: string, revision: number): void {
    const key = canonical(file);
    if (this.files.get(key)?.revision === revision) this.files.delete(key);
  }

  clearDirty(dir: string | undefined, subset?: readonly string[]): void {
    if (!dir) return;
    const base = path.resolve(dir);
    if (subset?.length) {
      for (const item of subset) this.files.delete(canonical(path.resolve(base, item)));
      return;
    }
    for (const [key, entry] of this.files) {
      if (isInside(base, entry.abs)) this.files.delete(key);
    }
  }

  /** Updates dirty state after os_file_write / os_file_edit or clears checked files after passing os_project_check. */
  syncToolResult(name: string, args: Record<string, unknown>, result: unknown, root?: string): unknown {
    if (!root || typeof result !== "object" || result === null) return result;
    const rec = result as Record<string, unknown>;
    if (name === "os_project_check") return this.clearIfPassed(root, args.cwd, rec);
    return this.recordIfEdit(root, name, args.path, rec);
  }

  private clearIfPassed(root: string, checkedCwd: unknown, rec: Record<string, unknown>) {
    if (rec.ok !== true) return rec;
    const scopeDir = typeof checkedCwd === "string" && checkedCwd.trim() ? path.resolve(root, checkedCwd) : root;
    this.clearDirty(scopeDir);
    return rec;
  }

  private recordIfEdit(root: string, name: string, filePath: unknown, rec: Record<string, unknown>) {
    if (name !== "os_file_write" && name !== "os_file_edit") return rec;
    if (rec.ok === false || typeof filePath !== "string") return rec;
    if (!isTrackableCodeFile(filePath, root)) return rec;
    this.recordModified(root, filePath);
    const dirty = this.listDirty(root);
    if (!dirty.length) return rec;
    const dirtyFilesRemaining = dirty.length <= MAX_REPORTED_DIRTY
      ? dirty
      : [...dirty.slice(0, MAX_REPORTED_DIRTY), `... (+${dirty.length - MAX_REPORTED_DIRTY} more)`];
    return { ...rec, dirtyFilesCount: dirty.length, dirtyFilesRemaining };
  }
}

export const sharedDirtyTracker = new DirtyFileTracker();
