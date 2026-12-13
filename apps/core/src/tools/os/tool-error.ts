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
  // A relative path that does not exist usually means the wrong base folder. The root itself is not echoed (it may hold a user name).
  const base = workspaceRoot && shown !== undefined && shown !== file && (code === "ENOENT" || code === "ENOTDIR")
    ? "(resolved from the workspace root, see viper_status; files elsewhere need an absolute path)" : undefined;
  return [code, syscall, shown, base].filter(Boolean).join(" ").slice(0, 400);
}
function relativeTo(file: string, root?: string) {
  if (!root) return file;
  const normalize = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const base = normalize(root), target = normalize(file);
  const inside = process.platform === "win32" ? target.toLowerCase().startsWith(base.toLowerCase() + "/") : target.startsWith(base + "/");
  return inside ? target.slice(base.length + 1) : file;
}

export function errorDetail(error: unknown, workspaceRoot?: string) {
  if (error instanceof DetailedToolError) return error.detail.slice(0, 2000);
  return systemDetail(error, workspaceRoot);
}
