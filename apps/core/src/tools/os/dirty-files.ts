import path from "node:path";

const TRACKED_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx|py|go|rs|php|java|rb|cs|c|cpp|h|hpp|kt|swift|dart|json)$/i;

function canonical(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInside(parentDir: string, absFile: string): boolean {
  const rel = path.relative(path.resolve(parentDir), absFile);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Tracks unverified code edits by resolved path so subpackage os_project_check and status reporting stay accurate.
 */
export class DirtyFileTracker {
  private readonly files = new Map<string, string>();

  recordModified(root: string | undefined, filePath: string): void {
    if (!root || !TRACKED_EXT.test(filePath)) return;
    const abs = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(root, filePath);
    this.files.set(canonical(abs), abs);
  }

  listDirty(dir: string | undefined): string[] {
    if (!dir) return [];
    const base = path.resolve(dir);
    const matches: string[] = [];
    for (const abs of this.files.values()) {
      if (isInside(base, abs)) matches.push(path.relative(base, abs).replace(/\\/g, "/"));
    }
    return matches;
  }

  clearDirty(dir: string | undefined, subset?: readonly string[]): void {
    if (!dir) return;
    const base = path.resolve(dir);
    if (subset?.length) {
      for (const item of subset) this.files.delete(canonical(path.resolve(base, item)));
      return;
    }
    for (const [key, abs] of this.files) {
      if (isInside(base, abs)) this.files.delete(key);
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
    this.recordModified(root, filePath);
    const dirty = this.listDirty(root);
    return dirty.length ? { ...rec, dirtyFilesRemaining: dirty } : rec;
  }
}

export const sharedDirtyTracker = new DirtyFileTracker();
