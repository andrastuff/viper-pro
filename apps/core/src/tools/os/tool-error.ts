import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Viper's own installation (dist/tools/os -> repo root). Agents often ask for Viper source files with repo-relative paths. */
const installationRoot = fileURLToPath(new URL("../../../../../", import.meta.url));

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
  const missingRelative = workspaceRoot && shown !== undefined && shown !== file && (code === "ENOENT" || code === "ENOTDIR");
  const base = missingRelative
    ? "(resolved from the workspace root, see viper_status; files elsewhere need an absolute path)" : undefined;
  // Same relative path exists in Viper's installation: name it, so the retry needs no exploration step.
  const suggestion = missingRelative ? existingElsewhere(shown!) : undefined;
  return [code, syscall, shown, base, suggestion && `It exists at ${suggestion} - retry with that absolute path.`]
    .filter(Boolean).join(" ").slice(0, 500);
}
function existingElsewhere(relative: string, roots = [installationRoot]) {
  if (!relative || path.isAbsolute(relative) || relative.split(/[\\/]/).includes("..")) return undefined;
  for (const root of roots) {
    const candidate = path.join(root, relative);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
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
