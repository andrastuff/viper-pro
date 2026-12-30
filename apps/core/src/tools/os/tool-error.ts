import { type Dirent, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/**
 * Error whose `detail` is safe to show the model (no credentials, no raw arguments).
 * Generic classification alone hides *why* an edit or check failed, which blocks self-correction.
 */
export class DetailedToolError extends Error {
  constructor(message: string, readonly detail: string) { super(message); this.name = "DetailedToolError"; }
}

/** Raised before a Python script starts: the given file does not exist. */
export class ScriptNotFoundError extends DetailedToolError {
  constructor(detail: string) { super("ENOENT Python script not found", detail); }
}

/** Raised before a Python script starts: the approved hash is missing or is not the hash of the file. */
export class ScriptChangedError extends Error {
  constructor() { super("File changed; read it and approve the current script hash"); }
}

/** Raised before any git work starts: the folder simply is not a repository. */
export class NotAGitRepositoryError extends DetailedToolError {
  constructor() { super("Invalid git workspace", "cwd is not inside a git repository; run `git init` first."); }
}

/** Raised before a write to `file` starts: its revision or the edit target no longer matches, so nothing was written. */
export class FileConflictError extends DetailedToolError {
  constructor(readonly file: string, message: string, detail: string) { super(message, detail); }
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
  const hints = missingFileHints(code, file, shown, workspaceRoot);
  return [code, syscall, shown, ...hints].filter(Boolean).join(" ").slice(0, 800);
}

function missingFileHints(code: string, file: string | undefined, shown: string | undefined, root: string | undefined) {
  if (code !== "ENOENT" && code !== "ENOTDIR") return [];
  const relative = root !== undefined && shown !== undefined && shown !== file;
  const found = relative ? existingNearby(shown, root) : [];
  return [relative ? "(resolved from the workspace root, see viper_status; files elsewhere need an absolute path)" : undefined,
    found.length ? `It exists at ${found.join(" and ")} - retry with the absolute path you meant.` : undefined,
    found.length === 0 ? sameNameHint(file, root) : undefined];
}

// The agent often guesses the folder but knows the name (2026-12-22 bench: 2 of 14 runs asked for <folder>/standard-models.json
// while the file sat in a sub-folder, then recovered by a grep). Same name below the nearest existing folder saves that detour.
// Three or more hits means a common name (index.ts): no suggestion then, a wrong guess would cost more than the search.
function sameNameHint(file: string | undefined, root: string | undefined): string | undefined {
  const hits = typeof file === "string" ? sameNameBelow(file) : [];
  if (hits.length === 0 || hits.length > 2) return undefined;
  return `Same name exists at ${hits.map(hit => relativeTo(hit, root)).join(" and ")} - use it if that is the one you meant.`;
}

const SEARCH_DIR_BUDGET = 1500;
const SEARCH_MAX_DEPTH = 8;
const SEARCH_SKIP = new Set(["node_modules", "dist", "build", "coverage", "__pycache__", "venv"]);
const PSEUDO_FS = new Set(["proc", "sys", "dev", "run"]);

/** Nearest folder above `missing` that exists; undefined when there is no name to look for. */
function nearestExisting(missing: string): string | undefined {
  if (path.basename(missing) === "") return undefined;
  let base = path.dirname(path.resolve(missing));
  while (!existsSync(base)) {
    const up = path.dirname(base);
    if (up === base) return undefined;
    base = up;
  }
  return base;
}

/**
 * A filesystem root, a top-level system folder (/etc, /usr, /home, ...), pseudo filesystems and the home folder are never
 * walked: a guessed path there would read whole foreign trees (other users' homes, all of /etc) for one hint.
 */
function neverWalked(base: string, home: string): boolean {
  const parts = path.relative(path.parse(base).root, base).split(path.sep).filter(Boolean);
  return parts.length <= 1 || (parts[0] === "home" && parts.length === 2) || PSEUDO_FS.has(parts[0]!) || base === home;
}

function walkable(entry: Dirent): boolean {
  return entry.isDirectory() && !entry.name.startsWith(".") && !SEARCH_SKIP.has(entry.name);
}

function sortedEntries(dir: string): Dirent[] {
  try { return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return []; }
}

/**
 * Bounded breadth-first lookup (at most SEARCH_DIR_BUDGET folders, only on a failed lookup, symlinks not followed) for an
 * entry with the same name (case-insensitive) below the nearest folder of `missing` that exists. Returns at most three hits,
 * shallowest first. Nothing is searched when that folder is a filesystem root, a top-level folder such as /etc or /home, a
 * user's home (/home/<name> or the home folder), or below /proc, /sys, /dev or /run. A search cut short by the
 * folder budget returns nothing: hits would not be known to be the only ones (a suggestion must not guess).
 */
export function sameNameBelow(missing: string, home: string = homedir()): string[] {
  const wanted = path.basename(missing).toLowerCase();
  const target = path.resolve(missing);
  const base = nearestExisting(missing);
  if (base === undefined || neverWalked(base, home)) return [];
  const hits: string[] = [];
  const queue: { dir: string; depth: number }[] = [{ dir: base, depth: 0 }];
  for (let visited = 0; queue.length > 0 && visited < SEARCH_DIR_BUDGET && hits.length < 3; visited++) {
    const { dir, depth } = queue.shift()!;
    const entries = sortedEntries(dir);
    const found = entries.filter(entry => entry.name.toLowerCase() === wanted).map(entry => path.join(dir, entry.name));
    hits.push(...found.filter(candidate => candidate !== target).slice(0, 3 - hits.length));
    if (depth >= SEARCH_MAX_DEPTH) continue;
    queue.push(...entries.filter(walkable).map(entry => ({ dir: path.join(dir, entry.name), depth: depth + 1 })));
  }
  return queue.length > 0 && hits.length < 3 ? [] : hits;
}

const MAX_CHILDREN = 60;
/**
 * Bounded lookup (a few hundred existsSync calls at most, only on a failed lookup) of `relative` in the folders where
 * projects usually live: the workspace's parent and grandparent, the home folder and /srv, /opt, /var/www, each with
 * its direct sub-folders. Returns at most two matches.
 */
const COMMON_PROJECT_DIRS = process.platform === "win32" ? [] : ["/srv", "/opt", "/var/www"];
function nearbyRoots(workspaceRoot: string, scanDirs?: readonly string[]) {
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
  return roots;
}

export function existingNearby(relative: string, workspaceRoot: string, scanDirs?: readonly string[]) {
  if (!relative || path.isAbsolute(relative) || relative.split(/[\\/]/).includes("..")) return [];
  const hits: string[] = [];
  for (const root of nearbyRoots(workspaceRoot, scanDirs)) {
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
