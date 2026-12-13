import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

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
  // The same relative path often exists in a project next to the workspace (/srv/app, /var/www/site, ~/code/x):
  // name it, so the retry needs no exploration step. Generic: nothing about any particular application.
  const found = missingRelative ? existingNearby(shown!, workspaceRoot!) : [];
  const suggestion = found.length ? `It exists at ${found.join(" and ")} - retry with the absolute path you meant.` : undefined;
  return [code, syscall, shown, base, suggestion].filter(Boolean).join(" ").slice(0, 500);
}

const MAX_CHILDREN = 60;
/**
 * Bounded lookup (a few hundred existsSync calls at most, only on a failed lookup) of `relative` in the folders where
 * projects usually live: the workspace's parent and grandparent, the home folder and /srv, /opt, /var/www, each with
 * its direct sub-folders. Returns at most two matches.
 */
const COMMON_PROJECT_DIRS = process.platform === "win32" ? [] : ["/srv", "/opt", "/var/www"];
export function existingNearby(relative: string, workspaceRoot: string, scanDirs?: readonly string[]) {
  if (!relative || path.isAbsolute(relative) || relative.split(/[\\/]/).includes("..")) return [];
  const roots = new Set<string>();
  const dirs = (scanDirs ?? [path.dirname(workspaceRoot), path.dirname(path.dirname(workspaceRoot)), homedir(), ...COMMON_PROJECT_DIRS])
    .filter(dir => dir && dir !== path.parse(dir).root);
  for (const dir of dirs) {
    roots.add(dir);
    try {
      const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries.slice(0, MAX_CHILDREN)) {
        if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") roots.add(path.join(dir, entry.name));
      }
    } catch { /* unreadable folder: skip */ }
  }
  const hits: string[] = [];
  for (const root of roots) {
    if (path.resolve(root) === path.resolve(workspaceRoot)) continue;
    const candidate = path.join(root, relative);
    if (!hits.includes(candidate) && existsSync(candidate)) hits.push(candidate);
    if (hits.length === 2) break;
  }
  return hits;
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
