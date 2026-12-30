import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { gitCommand, gitRoot, gitCheckpoint, gitDiff, gitRollback } from "../tools/os/git.js";
import { workspacePath } from "../tools/os/workspace.js";
import { markWorktreeRemoval } from "../tools/os/recovery-evidence.js";
import { WorktreeStorage, type WorktreeRecord } from "./storage.js";
const locks = new Set<string>();
const createQueues = new Map<string, Promise<unknown>>();
/**
 * Root of the main checkout, also when cwd is inside a managed worktree: the records live in
 * <main>/.viper/worktrees, so resolving to the worktree's own root looked for <wt>/.viper/worktrees/<id>.json.
 */
async function mainRepoRoot(cwd: string): Promise<string> {
  const root = await gitRoot(cwd);
  const common = path.resolve(root, (await gitCommand(root, ["rev-parse", "--git-common-dir"])).stdout.trim());
  return path.basename(common).toLowerCase() === ".git" ? path.dirname(common) : root;
}
/** Managed worktrees only: no switch/reset/clean of the source working tree, no auto merge. */
export class GitWorktrees {
  private constructor(private readonly store: WorktreeStorage) {}
  static async at(cwd: string) { return new GitWorktrees(new WorktreeStorage(await mainRepoRoot(cwd))); }
  async create(options: CreateOptions) {
    const root = this.store.root;
    const prev = createQueues.get(root) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(() => this.createLocked(options));
    createQueues.set(root, next);
    try { return await next; } finally { if (createQueues.get(root) === next) createQueues.delete(root); }
  }
  private async createLocked(options: CreateOptions) {
    await this.ignoreStorage(); await fs.mkdir(await this.store.directory(), { recursive: true });
    const id = randomBytes(6).toString("hex"), target = await this.store.target(id), branch = branchName(options.label, id);
    const base = options.includeWorkingTree === false ? (await gitCommand(this.store.root, ["rev-parse", "--verify", "HEAD"])).stdout.trim()
      : (await gitCheckpoint({ cwd: this.store.root, label: "worktree-base" })).commit;
    const record: WorktreeRecord = { version: 1, id, branch, base, createdAt: Date.now(), state: "creating" };
    await this.store.save(record, true);
    try {
      await gitCommand(this.store.root, ["-c", "core.hooksPath=", "worktree", "add", "-b", branch, "--", target, base], { raw: true });
      record.state = "ready"; await this.store.save(record);
      const dependencies = options.linkDependencies === false ? [] : await linkDependencies(this.store.root, target);
      return { ...record, path: target, includesWorkingTree: options.includeWorkingTree !== false, dependencies,
        next: "Use this path as cwd for edits/checks; inspect os_git_worktree_diff. Source files/index/HEAD were not changed. No automatic merge."
          + (dependencies.length ? " node_modules are linked to the source tree's (shared, read as-is): run npm install only if this experiment changes dependencies, after removing the link." : "") };
    } catch (error) { record.state = "failed"; await this.store.save(record); throw error; }
  }
  async list() {
    const page = await this.store.list(), directory = await this.store.directory();
    return { ...page, items: page.items.map(record => ({ ...record, path: path.join(directory, record.id) })),
      warning: "State is recorded metadata. Diff/rollback revalidate the actual worktree registration and branch." };
  }
  async diff(id: string, stat = true) {
    const { record, target } = await this.owned(id);
    return gitDiff({ cwd: target, base: record.base, stat, raw: true });
  }
  inspect(id: string) { return this.owned(id); }
  async rollback(id: string, dryRun = true, removeAdded = false) {
    const key = this.store.root + ":" + id; if (locks.has(key)) throw new Error("Worktree operation is busy"); locks.add(key);
    try {
      const { record, target } = await this.owned(id);
      return gitRollback({ cwd: target, checkpoint: record.base, dryRun, removeAdded, raw: true });
    } finally { locks.delete(key); }
  }
  async remove(id: string, dryRun = true, force = false) {
    const key = this.store.root + ":" + id; if (locks.has(key)) throw new Error("Worktree operation is busy"); locks.add(key);
    try {
      const removal = { target: await this.store.target(id), dryRun };
      const { record, target, exists } = await this.removable(id, force).catch((error: unknown) => {
        throw error instanceof Error ? markWorktreeRemoval(error, removal) : error;
      });
      if (dryRun) {
        const linked = exists ? await findLinkedDependencies(target) : [];
        return markWorktreeRemoval({ dryRun: true, id, branch: record.branch, path: target, unlinkedDependencies: linked,
          wouldRemoveWorktree: exists, wouldDeleteBranch: true, wouldDeleteMetadata: true }, removal);
      }
      return markWorktreeRemoval(await this.executeRemove(id, record.branch, target, exists, force), removal);
    } finally { locks.delete(key); }
  }
  /** Checks only: an error from here means nothing was removed. */
  private async removable(id: string, force: boolean) {
    const record = await this.store.load(id), target = await this.store.target(id);
    const exists = await fs.lstat(target).then(() => true, () => false);
    if (record.state === "ready" && exists) await this.owned(id);
    else if (!force) throw new Error("Managed worktree is not ready or missing; pass force=true to clean up metadata");
    return { record, target, exists };
  }
  private async executeRemove(id: string, branch: string, target: string, exists: boolean, force: boolean) {
    const unlinkedDependencies = exists ? await unlinkDependencies(target) : [];
    if (exists) {
      await gitCommand(this.store.root, ["worktree", "remove", ...(force ? ["--force"] : []), "--", target], { raw: true });
    } else {
      await gitCommand(this.store.root, ["worktree", "prune"], { allowFail: true });
    }
    await gitCommand(this.store.root, ["branch", "-D", "--", branch], { allowFail: true });
    await fs.unlink(await this.store.file(id)).catch(() => undefined);
    return { dryRun: false, removed: true, id, branch, path: target, unlinkedDependencies };
  }
  private async owned(id: string) {
    const record = await this.store.load(id), target = await this.store.target(id);
    if (record.state !== "ready") throw new Error("Managed worktree is not ready; inspect its state before recovery");
    const registered = await listWorktreePaths(this.store.root);
    if (!registered.has(await normalizePath(target))) throw new Error("Managed worktree registration is missing");
    const actual = await gitRoot(target), branch = (await gitCommand(target, ["symbolic-ref", "--short", "HEAD"])).stdout.trim();
    if (actual !== target || branch !== record.branch) throw new Error("Managed worktree identity changed; refusing mutation");
    return { record, target };
  }
  private async ignoreStorage() {
    await this.excludePattern(".viper/worktrees/probe", "/.viper/worktrees/");
    for (const dir of PACKAGE_DIRS) {
      const base = dir === "." ? "node_modules" : `${dir}/node_modules`;
      await this.excludePattern(`${base}/probe`, `${base}/`);
    }
  }
  /** Shared info/exclude entry (no commit, no source change). A trailing slash matches directories only, so the
   *  dependency *link* (a symlink/junction, not a directory to Git) also needs the slash-less form to stay ignored. */
  private async excludePattern(probe: string, pattern: string) {
    const check = await gitCommand(this.store.root, ["check-ignore", "--quiet", probe], { allowFail: true });
    if (check.exitCode === 0) return;
    const common = path.resolve(this.store.root, (await gitCommand(this.store.root, ["rev-parse", "--git-common-dir"])).stdout.trim());
    const exclude = await workspacePath(this.store.root, path.join(common, "info/exclude"));
    const current = await fs.readFile(exclude, "utf8").catch(() => "");
    const shared = pattern.endsWith("/") ? pattern.slice(0, -1) : pattern;
    const lines = current.split(/\r?\n/).filter(line => line.trim().length > 0).join("\n");
    const next = [lines, pattern, shared].filter(item => item.length > 0);
    const deduped = next.filter((line, index) => next.indexOf(line) === index).join("\n");
    if (deduped === lines) return;
    await fs.mkdir(path.dirname(exclude), { recursive: true });
    await fs.writeFile(exclude, `\n# Viper managed experiments\n${deduped}\n`, "utf8");
  }
}
interface CreateOptions { label?: string | undefined; includeWorkingTree?: boolean | undefined; linkDependencies?: boolean | undefined }
/** Registered worktree paths. `git worktree list -z` needs git >= 2.36 and older hosts rejected it (exit 129),
 *  so parse the default porcelain output: one `worktree <path>` line per entry, blank-line separated. */
async function listWorktreePaths(root: string) {
  const stdout = (await gitCommand(root, ["worktree", "list", "--porcelain"])).stdout;
  const paths = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) paths.add(await normalizePath(line.slice("worktree ".length)));
  }
  return paths;
}
/** Git prints forward slashes; Windows targets may carry backslashes and a short 8.3 form. */
async function normalizePath(value: string) {
  const real = await fs.realpath(value).catch(() => value);
  return real.replace(/\\/g, "/").replace(/\/+$/, "");
}
const PACKAGE_DIRS = [".", "apps/core", "apps/ui"];
/**
 * Worktrees have no node_modules (ignored by Git), so tests/typechecks could not run there. Link each existing source
 * node_modules (junction on Windows: no admin rights needed; symlink elsewhere). Removing the worktree removes the link,
 * never the target. Best effort: a package that cannot be linked is simply skipped.
 */
async function linkDependencies(root: string, target: string) {
  const linked: string[] = [];
  for (const dir of PACKAGE_DIRS) {
    const source = path.join(root, dir, "node_modules"), link = path.join(target, dir, "node_modules");
    try {
      if (!(await fs.stat(source)).isDirectory() || !(await fs.stat(path.join(target, dir, "package.json"))).isFile()) continue;
      if (await fs.lstat(link).then(() => true, () => false)) continue;
      await fs.symlink(source, link, "junction"); linked.push(dir);
    } catch { /* not a package here, or links not permitted */ }
  }
  return linked;
}
async function findLinkedDependencies(target: string) {
  const linked: string[] = [];
  for (const dir of PACKAGE_DIRS) {
    const link = path.join(target, dir, "node_modules");
    try {
      if ((await fs.lstat(link)).isSymbolicLink()) linked.push(dir);
    } catch { /* not present */ }
  }
  return linked;
}
async function unlinkDependencies(target: string) {
  const unlinked: string[] = [];
  for (const dir of PACKAGE_DIRS) {
    const link = path.join(target, dir, "node_modules");
    try {
      if (!(await fs.lstat(link)).isSymbolicLink()) continue;
      await fs.unlink(link);
      unlinked.push(dir);
    } catch { /* best effort */ }
  }
  return unlinked;
}
function branchName(label: string | undefined, id: string) {
  const slug = (label ?? "experiment").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "experiment";
  return "viper/" + slug + "-" + id;
}
