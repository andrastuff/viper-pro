import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { executeProgram } from "./shell.js";
import { DetailedToolError } from "./tool-error.js";
import { workspacePath } from "./workspace.js";

/**
 * Safety net for self-modification: checkpoints are commits stored under refs/viper/checkpoints/*.
 * They snapshot tracked + untracked (non-ignored) files WITHOUT touching HEAD, the branch, the index or the working tree,
 * so they never interfere with the user's (or another agent's) git workflow. Ignored files such as .env are never captured.
 */
const PREFIX = "refs/viper/checkpoints/";
export { git as gitCommand, top as gitRoot, snapshotTree };
const IDENTITY = { GIT_AUTHOR_NAME: "Viper Pro", GIT_AUTHOR_EMAIL: "viper@localhost", GIT_COMMITTER_NAME: "Viper Pro",
  GIT_COMMITTER_EMAIL: "viper@localhost", GIT_TERMINAL_PROMPT: "0" };

/** raw=true disables autocrlf so checkpoints store and restore exact bytes (no LF/CRLF rewriting on Windows). */
async function git(cwd: string, args: readonly string[], options: { env?: Record<string, string>; allowFail?: boolean; maxBufferBytes?: number; signal?: AbortSignal | undefined; raw?: boolean } = {}) {
  const result = await executeProgram("git", ["--literal-pathspecs", "-c", "core.quotepath=false", "-c", "core.safecrlf=false",
    ...(options.raw ? ["-c", "core.autocrlf=false"] : []), ...args], { cwd, timeoutMs: 180000,
    maxBufferBytes: options.maxBufferBytes ?? 65536, env: { ...IDENTITY, ...options.env }, ...(options.signal ? { signal: options.signal } : {}) });
  if (result.exitCode !== 0 && !options.allowFail) throw new DetailedToolError("git command failed", `git ${args[0]} exited ${result.exitCode}: ${result.stderr.trim().slice(-800)}`);
  return result;
}
async function top(cwd: string) {
  const result = await git(cwd, ["rev-parse", "--show-toplevel"], { allowFail: true });
  if (result.exitCode !== 0) throw new DetailedToolError("Invalid git workspace", "cwd is not inside a git repository; run `git init` first.");
  return path.resolve(result.stdout.trim());
}
export async function assertGitWorkspace(cwd: string, workspaceRoot: string) {
  await workspacePath(workspaceRoot, await top(cwd));
}
function safePaths(paths: readonly string[] | undefined) {
  for (const value of paths ?? []) if (!value || value.startsWith("-") || path.isAbsolute(value) || value.split(/[\\/]/).includes(".."))
    throw new DetailedToolError("Invalid git path", `Paths must be relative to the repository and inside it: ${value}`);
  return paths?.length ? [...paths] : [];
}
async function hasHead(root: string) { return (await git(root, ["rev-parse", "--verify", "-q", "HEAD"], { allowFail: true })).exitCode === 0; }
/** A missing revision is a valid probe result. Preserve actual Git and execution errors. */
export async function gitVerifyRevision(cwd: string, revision: string, signal?: AbortSignal) {
  const root = await top(cwd);
  const result = await git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", revision + "^{commit}"],
    { allowFail: true, signal });
  if (!result.timedOut && !result.cancelled && !result.truncated) {
    if (result.exitCode === 0) return { found: true, commit: result.stdout.trim() };
    if (result.exitCode === 1 && result.stderr.trim() === "") return { found: false };
  }
  throw new DetailedToolError("Git revision verification failed", `git rev-parse exited ${result.exitCode}: ${result.stderr.trim().slice(-800)}`);
}
/** Tree object of the current working tree (tracked + untracked, honours .gitignore) via a throwaway index. */
async function snapshotTree(root: string, raw = false) {
  const temporary = path.join(os.tmpdir(), "viper-index-" + randomUUID());
  const realIndex = path.resolve(root, (await git(root, ["rev-parse", "--git-path", "index"])).stdout.trim());
  await fs.copyFile(realIndex, temporary).catch(() => undefined); // seeds the stat cache so unchanged files are not re-hashed
  try {
    // A raw snapshot must not reuse stat info from the normalized real index, or CRLF files would be skipped.
    if (raw) await fs.rm(temporary, { force: true });
    await git(root, ["add", "-A"], { env: { GIT_INDEX_FILE: temporary }, raw });
    return (await git(root, ["write-tree"], { env: { GIT_INDEX_FILE: temporary }, raw })).stdout.trim();
  } finally { await fs.rm(temporary, { force: true }); }
}
async function resolveBase(root: string, base: string | undefined) {
  const value = base?.trim() || "HEAD";
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value) && (await git(root, ["rev-parse", "--verify", "-q", PREFIX + value], { allowFail: true })).exitCode === 0) return PREFIX + value;
  if (!/^[A-Za-z0-9][A-Za-z0-9._\/~^@{}-]{0,127}$/.test(value)) throw new DetailedToolError("Invalid git revision", `Unsupported revision: ${value}`);
  if ((await git(root, ["rev-parse", "--verify", "-q", value + "^{commit}"], { allowFail: true })).exitCode !== 0) throw new DetailedToolError("Invalid git revision", `Unknown checkpoint or revision: ${value}`);
  return value;
}
async function checkpoints(root: string, limit = 20) {
  const out = (await git(root, ["for-each-ref", "--sort=-creatordate", "--count=" + limit, "--format=%(refname:strip=3)\t%(objectname:short)\t%(creatordate:iso8601)\t%(subject)", PREFIX])).stdout;
  return out.split("\n").filter(Boolean).map(line => { const [name, commit, created, subject] = line.split("\t"); return { name, commit, created, subject }; });
}

/** Compact by default (PLAN 12.6): counts per status plus the first 30 paths; summary=false lists up to 200. */
export async function gitStatus(options: { cwd: string; summary?: boolean | undefined }) {
  const root = await top(options.cwd);
  const out = (await git(root, ["status", "--porcelain=v1", "-b", "--untracked-files=all"])).stdout.split("\n").filter(Boolean);
  const branch = out[0]?.startsWith("## ") ? out.shift()!.slice(3) : null;
  const changes = out.map(line => ({ status: line.slice(0, 2), path: line.slice(3) }));
  const limit = options.summary === false ? 200 : 30;
  return { root, branch, changedCount: changes.length, counts: statusCounts(changes), changes: changes.slice(0, limit),
    truncated: changes.length > limit, checkpoints: await checkpoints(root) };
}

const STATUS_NAMES: Readonly<Record<string, string>> = { "?": "untracked", M: "modified", A: "added", D: "deleted", R: "renamed", C: "copied", U: "conflicted" };
function statusCounts(changes: readonly { status: string }[]) {
  const counts: Record<string, number> = {};
  for (const { status } of changes) {
    const code = status.includes("U") ? "U" : status.trim()[0] ?? "?";
    const name = STATUS_NAMES[code] ?? "other"; counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}

export async function gitDiff(options: { cwd: string; base?: string | undefined; paths?: readonly string[] | undefined; stat?: boolean | undefined; maxBytes?: number | undefined; raw?: boolean }) {
  const root = await top(options.cwd); const paths = safePaths(options.paths);
  if (!options.base && !await hasHead(root)) throw new DetailedToolError("Invalid git revision", "Repository has no commits; pass a checkpoint as base.");
  const base = await resolveBase(root, options.base); const tree = await snapshotTree(root, options.raw || base.startsWith(PREFIX));
  const maxBytes = Math.min(Math.max(options.maxBytes ?? 24000, 1024), 65536);
  const names = (await git(root, ["diff", "--name-status", "--no-renames", base, tree, "--", ...paths])).stdout.split("\n").filter(Boolean)
    .map(line => { const [status, file] = line.split("\t"); return { status, path: file }; });
  const body = await git(root, ["diff", "--no-color", "--no-ext-diff", options.stat === false ? "-U3" : "--stat=160", base, tree, "--", ...paths], { maxBufferBytes: maxBytes });
  return { root, base, includesUntracked: true, files: names.slice(0, 300), fileCount: names.length, diff: body.stdout, truncated: body.truncated ?? false };
}

export async function gitCheckpoint(options: { cwd: string; label?: string | undefined }) {
  const root = await top(options.cwd); const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
  const label = (options.label ?? "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  let name = label ? `${label}-${stamp}` : `cp-${stamp}`;
  for (let i = 2; (await git(root, ["rev-parse", "--verify", "-q", PREFIX + name], { allowFail: true })).exitCode === 0; i++) name = `${label || "cp"}-${stamp}-${i}`;
  const tree = await snapshotTree(root, true); const head = await hasHead(root);
  const commit = (await git(root, ["commit-tree", tree, ...(head ? ["-p", "HEAD"] : []), "-m", "viper checkpoint: " + (options.label ?? name)])).stdout.trim();
  await git(root, ["update-ref", PREFIX + name, commit]);
  const pending = (await git(root, ["status", "--porcelain", "--untracked-files=all"])).stdout.split("\n").filter(Boolean).length;
  const changed = head ? `${pending} changed or untracked file(s) vs HEAD` : "initial snapshot";
  return { root, name, ref: PREFIX + name, commit, tree, changedSinceHead: changed || "no changes vs HEAD",
    note: "Snapshot of tracked + untracked files (ignored files like .env excluded). HEAD, branch and index untouched." };
}

export async function gitRollback(options: { cwd: string; checkpoint: string; paths?: readonly string[] | undefined; dryRun?: boolean | undefined; removeAdded?: boolean | undefined; raw?: boolean }) {
  const root = await top(options.cwd); const paths = safePaths(options.paths); const source = await resolveBase(root, options.checkpoint);
  const raw = options.raw || source.startsWith(PREFIX); const current = await snapshotTree(root, raw);
  const changes = (await git(root, ["diff", "--name-status", "--no-renames", source, current, "--", ...paths])).stdout.split("\n").filter(Boolean)
    .map(line => { const [status, file] = line.split("\t"); return { status: status!, path: file! }; });
  const restore = changes.filter(change => change.status !== "A").map(change => change.path);
  const added = changes.filter(change => change.status === "A").map(change => change.path);
  if (options.dryRun) return { root, source, dryRun: true, wouldRestore: restore.slice(0, 300), addedSinceCheckpoint: added.slice(0, 300),
    willRemoveAdded: Boolean(options.removeAdded), changeCount: changes.length };
  if (!changes.length) return { root, source, restored: [], removed: [], note: "Working tree already matches the checkpoint." };
  const safety = await gitCheckpoint({ cwd: root, label: "pre-rollback" }); // rollback itself is reversible
  for (let i = 0; i < restore.length; i += 100) await git(root, ["restore", "--source=" + source, "--worktree", "--", ...restore.slice(i, i + 100)], { raw });
  const removed: string[] = [];
  if (options.removeAdded) for (const file of added) {
    const target = path.resolve(root, file); const rel = path.relative(root, target);
    if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
    await fs.rm(target, { force: true }); removed.push(file);
  }
  return { root, source, restored: restore.slice(0, 300), removed: removed.slice(0, 300),
    keptAddedFiles: options.removeAdded ? [] : added.slice(0, 300), safetyCheckpoint: safety.name,
    note: `Undo this rollback with os_git_rollback checkpoint=${safety.name} removeAdded=true.` };
}
