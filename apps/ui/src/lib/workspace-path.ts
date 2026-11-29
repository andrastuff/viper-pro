import fs from "node:fs";
import path from "node:path";

/** Real path of the nearest existing ancestor (so a not-yet-created file is judged by where it would land). */
function realExisting(target: string): string {
  let current = path.resolve(target);
  const tail: string[] = [];
  for (;;) {
    try { return path.join(fs.realpathSync(current), ...tail.reverse()); }
    catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(target);
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * True only when `target` is the workspace root or lies inside it, after resolving symlinks.
 * Compares path segments (not string prefixes), so a sibling like `/repo-evil` is not inside `/repo`.
 */
export function isInsideWorkspace(target: string, root: string): boolean {
  if (target.includes("\0")) return false;
  const rel = path.relative(realExisting(root), realExisting(target));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
