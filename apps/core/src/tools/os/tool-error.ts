import { realpathSync } from "node:fs";

/**
 * Error whose `detail` is safe to show the model (no credentials, no raw arguments).
 * Generic classification alone hides *why* an edit or check failed, which blocks self-correction.
 */
export class DetailedToolError extends Error {
  constructor(message: string, readonly detail: string) { super(message); this.name = "DetailedToolError"; }
}

const SYSTEM_CODES = new Set(["ENOENT", "ENOTDIR", "EISDIR", "EACCES", "EPERM", "EBUSY", "EEXIST", "ENOTEMPTY", "ELOOP", "EMFILE", "ENAMETOOLONG"]);

/**
 * Filesystem errors from Node carry a stable code, the syscall and the path the agent itself asked for.
 * Showing them (path relative to the workspace when possible) turns "No successful result" into an actionable fix.
 */
function systemDetail(error: unknown, workspaceRoot?: string) {
  if (!(error instanceof Error)) return undefined;
  const { code, syscall, path: file } = error as NodeJS.ErrnoException;
  if (!code || !SYSTEM_CODES.has(code)) return undefined;
  const shown = typeof file === "string" ? relativeTo(file, workspaceRoot) : undefined;
  return [code, syscall, shown].filter(Boolean).join(" ").slice(0, 400);
}
function relativeTo(file: string, root?: string) {
  if (!root) return file;
  const normalize = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const target = normalize(file);
  // Node reports the real path, so a workspace reached through a symlink (macOS /var, a linked home) must match by its real path too.
  for (const candidate of [root, realRoot(root)]) {
    const base = normalize(candidate);
    const inside = process.platform === "win32" ? target.toLowerCase().startsWith(base.toLowerCase() + "/") : target.startsWith(base + "/");
    if (inside) return target.slice(base.length + 1);
  }
  return file;
}
function realRoot(root: string) {
  try { return realpathSync(root); } catch { return root; }
}

export function errorDetail(error: unknown, workspaceRoot?: string) {
  if (error instanceof DetailedToolError) return error.detail.slice(0, 2000);
  return systemDetail(error, workspaceRoot);
}
