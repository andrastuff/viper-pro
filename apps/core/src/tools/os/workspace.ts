import path from "node:path";
import fs from "node:fs/promises";
import { normalizeOsPath } from "./paths.js";

/** Resolve existing symlinks and the nearest existing ancestor for new file destinations. */
export async function workspacePath(root: string, value: string) {
  const canonicalRoot = await fs.realpath(root);
  const requested = normalizeOsPath(value, canonicalRoot);
  let ancestor = requested; const missing: string[] = [];
  for (;;) {
    try { ancestor = await fs.realpath(ancestor); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) throw new Error("Workspace path unavailable");
      missing.unshift(path.basename(ancestor)); ancestor = parent;
    }
  }
  const resolved = path.join(ancestor, ...missing); const relative = path.relative(canonicalRoot, resolved);
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw new Error("Path is outside the configured workspace");
  return resolved;
}
