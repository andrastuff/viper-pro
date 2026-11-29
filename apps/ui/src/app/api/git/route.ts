import { NextResponse, type NextRequest } from "next/server";
import { execFile } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { standaloneAuth } from "@/lib/auth/session";
import { requireWorkspaceAccess } from "@/lib/auth/route-guard";

const run = promisify(execFile);

export interface GitChange {
  readonly path: string;
  /** M modified, A added, D deleted, R renamed, U untracked. */
  readonly status: string;
  readonly staged: boolean;
  readonly additions: number;
  readonly deletions: number;
}

function findWorkspaceRoot(): string {
  let cur = process.cwd();
  for (let i = 0; i < 4; i++) {
    if (path.basename(cur) === "apps") return path.dirname(cur);
    cur = path.dirname(cur);
  }
  return path.resolve(process.cwd(), "..", "..");
}

/** Repo (absolute path) the current request operates on; falls back to the workspace root. */
const repoStore = new AsyncLocalStorage<string>();

export interface RepoInfo {
  readonly path: string;
  readonly name: string;
  readonly branch: string;
  readonly changes: number;
  readonly ahead: number;
  readonly behind: number;
  readonly custom: boolean;
}

async function summarize(dir: string, root: string, custom: boolean): Promise<RepoInfo> {
  const sh = (args: string[]) => run("git", args, { cwd: dir, maxBuffer: 8 * 1024 * 1024 }).then((r) => r.stdout, () => "");
  const [branch, status, counts] = await Promise.all([
    sh(["rev-parse", "--abbrev-ref", "HEAD"]),
    sh(["status", "--porcelain=v1", "--untracked-files=all"]),
    sh(["rev-list", "--left-right", "--count", "@{u}...HEAD"]),
  ]);
  const [behind = 0, ahead = 0] = counts.trim().split(/\s+/).map(Number);
  return { path: custom ? dir : path.relative(root, dir), custom, name: path.basename(dir), branch: branch.trim(), changes: status.split("\n").filter(Boolean).length, ahead: ahead || 0, behind: behind || 0 };
}

const EXTRAS_FILE = path.join(os.homedir(), ".viper-pro", "git-repos.json");

async function readExtras(): Promise<string[]> {
  try {
    const data: unknown = JSON.parse(await readFile(EXTRAS_FILE, "utf8"));
    return Array.isArray(data) ? data.filter((p): p is string => typeof p === "string" && path.isAbsolute(p)) : [];
  } catch { return []; }
}

async function writeExtras(list: readonly string[]): Promise<void> {
  await mkdir(path.dirname(EXTRAS_FILE), { recursive: true });
  await writeFile(EXTRAS_FILE, JSON.stringify([...new Set(list)], null, 2));
}

/** Folder browser: sub-folders of `dir` (inside the home directory), flagged when they are git repos. */
async function browseFolders(dir: string) {
  const home = os.homedir();
  const target = path.resolve(dir || path.dirname(findWorkspaceRoot()));
  if (target !== home && !target.startsWith(home + path.sep)) throw new Error("Folder di luar home tidak diizinkan");
  const entries = await readdir(target, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules");
  const list = await Promise.all(dirs.map(async (e) => ({ name: e.name, path: path.join(target, e.name), isRepo: await isRepo(path.join(target, e.name)) })));
  list.sort((a, b) => a.name.localeCompare(b.name));
  return { path: target, parent: target === home ? null : path.dirname(target), isRepo: await isRepo(target), entries: list };
}

async function isRepo(dir: string): Promise<boolean> {
  return stat(path.join(dir, ".git")).then(() => true, () => false);
}

/** Workspace root plus nested repositories (up to 2 levels deep, skipping node_modules and dot folders). */
async function discoverRepos(): Promise<RepoInfo[]> {
  const root = findWorkspaceRoot();
  const dirs: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (await isRepo(dir)) dirs.push(dir);
    if (depth >= 2) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules") await walk(path.join(dir, e.name), depth + 1);
    }
  };
  await walk(root, 0);
  const extras = (await readExtras()).filter((d) => !dirs.includes(d));
  const valid = (await Promise.all(extras.map(async (d) => (await isRepo(d)) ? d : null))).filter((d): d is string => d !== null);
  return Promise.all([...dirs.map((d) => summarize(d, root, false)), ...valid.map((d) => summarize(d, root, true))]);
}

/** Maps a client-supplied relative repo path to an absolute dir, only if it is a discovered repo. */
async function resolveRepo(rel: unknown): Promise<string> {
  const root = findWorkspaceRoot();
  if (typeof rel !== "string" || rel === "") return root;
  const repos = await discoverRepos();
  if (!repos.some((r) => r.path === rel)) throw new Error("Repository tidak dikenal");
  return path.isAbsolute(rel) ? rel : path.resolve(root, rel);
}

async function git(args: readonly string[]): Promise<string> {
  const { stdout } = await run("git", [...args], { cwd: repoStore.getStore() ?? findWorkspaceRoot(), maxBuffer: 8 * 1024 * 1024 });
  return stdout;
}

function statusLetter(xy: string): string {
  if (xy === "??") return "U";
  const code = xy.replace(/\s/g, "")[0] ?? "M";
  return "MADRC".includes(code) ? code : "M";
}

type Counts = ReadonlyMap<string, { a: number; d: number }>;

function parseNumstat(numstat: string): Counts {
  const counts = new Map<string, { a: number; d: number }>();
  const parts = numstat.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/.exec(parts[i] ?? "");
    if (!m) continue;
    let file = m[3] ?? "";
    if (file === "") { file = parts[i + 2] ?? ""; i += 2; }
    counts.set(file, { a: m[1] === "-" ? 0 : Number(m[1]), d: m[2] === "-" ? 0 : Number(m[2]) });
  }
  return counts;
}

function parsePorcelain(porcelain: string, counts: Counts): GitChange[] {
  const entries = porcelain.split("\0");
  const changes: GitChange[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    const file = entry.slice(3);
    if (xy[0] === "R" || xy[0] === "C") i += 1;
    const c = counts.get(file);
    const staged = xy[0] !== " " && xy[0] !== "?";
    changes.push({ path: file, status: statusLetter(xy), staged, additions: c?.a ?? 0, deletions: c?.d ?? 0 });
  }
  return changes;
}

async function listChanges(): Promise<readonly GitChange[]> {
  const [porcelain, numstat] = await Promise.all([
    git(["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
    git(["diff", "HEAD", "--numstat", "-z"]).catch(() => ""),
  ]);
  return parsePorcelain(porcelain, parseNumstat(numstat));
}

function suggestMessage(changes: readonly GitChange[]): string {
  if (changes.length === 0) return "";
  const verb = changes.every((c) => c.status === "U" || c.status === "A") ? "add"
    : changes.every((c) => c.status === "D") ? "remove" : "update";
  const names = changes.slice(0, 3).map((c) => path.basename(c.path));
  const rest = changes.length - names.length;
  return `${verb} ${names.join(", ")}${rest > 0 ? ` and ${rest} more file${rest > 1 ? "s" : ""}` : ""}`;
}

/** Same guard as the other workspace routes: a verified session (not just a cookie), same origin for writes. */
async function unauthorized(request: NextRequest) {
  return requireWorkspaceAccess(request);
}

const SAFE_REF = /^[\w][\w./-]*$/;

function tail(text: string): string {
  return text.trim().split("\n").slice(-6).join("\n");
}

/** Local + remote branch names (without remote HEAD aliases). */
async function listBranches(): Promise<string[]> {
  const out = await git(["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"]);
  return out.split("\n").map((s) => s.trim()).filter((s) => s && !s.endsWith("/HEAD") && s !== "origin");
}

class ActionError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

interface ActionCtx { readonly upstream: string; readonly dirty: boolean; readonly branch: string }
type ActionHandler = (ctx: ActionCtx) => Promise<string>;

function needUpstream(ctx: ActionCtx): void {
  if (!ctx.upstream) throw new ActionError("Branch belum punya upstream");
}

async function doMerge(ctx: ActionCtx): Promise<string> {
  if (!SAFE_REF.test(ctx.branch) || !(await listBranches()).includes(ctx.branch)) throw new ActionError("Branch tidak valid");
  if (ctx.dirty) throw new ActionError("Commit atau stash perubahan dulu sebelum merge", 409);
  return tail(await git(["merge", "--no-edit", ctx.branch])) || `Merge ${ctx.branch} selesai`;
}

const ACTIONS: Readonly<Record<string, ActionHandler>> = {
  fetch: async () => { await git(["fetch", "--all", "--prune"]); return "Fetch selesai"; },
  pull: async (c) => { needUpstream(c); return tail(await git(["pull", "--no-rebase", "--autostash"])) || "Pull selesai"; },
  "pull-rebase": async (c) => { needUpstream(c); return tail(await git(["pull", "--rebase", "--autostash"])) || "Pull (rebase) selesai"; },
  push: async (c) => tail(await git(c.upstream ? ["push"] : ["push", "-u", "origin", "HEAD"])) || "Push selesai",
  sync: async (c) => { needUpstream(c); await git(["pull", "--no-rebase", "--autostash"]); await git(["push"]); return "Sync berhasil"; },
  merge: doMerge,
  "merge-abort": async () => { await git(["merge", "--abort"]); return "Merge dibatalkan"; },
};

async function failure(err: unknown): Promise<NextResponse> {
  if (err instanceof ActionError) return NextResponse.json({ error: err.message }, { status: err.status });
  const e = err as { stderr?: string; stdout?: string; message?: string };
  const conflicted = (await git(["diff", "--name-only", "--diff-filter=U"]).catch(() => "")).trim();
  const detail = conflicted
    ? `Konflik di: ${conflicted.split("\n").join(", ")}. Selesaikan manual atau batalkan merge.`
    : tail(e.stderr || e.stdout || e.message || String(err));
  return NextResponse.json({ error: detail, conflict: conflicted !== "" }, { status: 500 });
}

async function gitAction(action: string, body: { branch?: unknown }): Promise<NextResponse> {
  const handler = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!handler) return NextResponse.json({ error: `Aksi tidak dikenal: ${action}` }, { status: 400 });
  try {
    const upstream = (await git(["rev-parse", "--abbrev-ref", "@{u}"]).catch(() => "")).trim();
    const dirty = (await git(["status", "--porcelain"])).trim() !== "";
    const branch = typeof body.branch === "string" ? body.branch.trim() : "";
    return NextResponse.json({ ok: true, message: await handler({ upstream, dirty, branch }) });
  } catch (err) {
    return failure(err);
  }
}

export interface GitCommit {
  readonly hash: string;
  readonly subject: string;
  readonly refs: readonly string[];
  readonly outgoing: boolean;
  readonly head: boolean;
}

/** Recent commits (newest first); commits not yet on the upstream are flagged outgoing. */
async function listHistory(): Promise<GitCommit[]> {
  const out = await git(["log", "-40", "--format=%h%x09%s%x09%D"]).catch(() => "");
  const outgoing = new Set((await git(["rev-list", "--abbrev-commit", "@{u}..HEAD"]).catch(() => "")).split("\n").map((h) => h.trim()).filter(Boolean));
  return out.split("\n").filter(Boolean).map((line) => {
    const [hash = "", subject = "", decor = ""] = line.split("\t");
    const refs = decor.split(",").map((r) => r.trim().replace(/^HEAD -> /, "").replace(/^tag: /, "")).filter((r) => r && r !== "HEAD" && !r.endsWith("/HEAD"));
    const short = [...outgoing].some((o) => hash.startsWith(o.slice(0, 7)) || o.startsWith(hash));
    return { hash, subject, refs, outgoing: short, head: decor.includes("HEAD") };
  });
}

export async function GET(request: NextRequest) {
  const denied = await unauthorized(request);
  if (denied) return denied;
  try {
    const browse = request.nextUrl.searchParams.get("browse");
    if (browse !== null) return NextResponse.json(await browseFolders(browse));
    const dir = await resolveRepo(request.nextUrl.searchParams.get("repo"));
    const file = request.nextUrl.searchParams.get("file");
    if (file) return await repoStore.run(dir, () => readFileDiff(file));
    if (request.nextUrl.searchParams.get("diff") === "1") return await repoStore.run(dir, () => readDiff());
    return await repoStore.run(dir, () => readState(dir));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

const DIFF_LIMIT = 50_000;

function safeRepoFile(file: string): string {
  const repoDir = repoStore.getStore() ?? findWorkspaceRoot();
  const resolved = path.resolve(repoDir, file);
  if (resolved !== repoDir && !resolved.startsWith(repoDir + path.sep)) throw new ActionError("Path file tidak valid");
  return resolved;
}

async function readFileDiff(file: string) {
  const abs = safeRepoFile(file);
  const changes = await listChanges();
  const entry = changes.find((c) => c.path === file);
  let diff = "";
  if (entry?.status === "U") {
    const body = await readFile(abs, "utf8").catch(() => "");
    diff = body.includes("\u0000")
      ? "(Binary file)"
      : `--- /dev/null\n+++ b/${file}\n${body.split("\n").slice(0, 200).map((l) => `+${l}`).join("\n")}`;
  } else {
    diff = await git(["diff", "HEAD", "--no-color", "--unified=3", "--", file]).catch(() => "");
    if (!diff.trim()) diff = await git(["diff", "--cached", "--no-color", "--unified=3", "--", file]).catch(() => "");
  }
  return NextResponse.json({ file, diff: diff.slice(0, DIFF_LIMIT), truncated: diff.length > DIFF_LIMIT });
}

/** Diff of everything a commit would include (tracked changes vs HEAD + new files), trimmed for the model. */
async function readDiff() {
  const tracked = await git(["diff", "HEAD", "--no-color", "--unified=2", "--", ".", ":(exclude)*lock*", ":(exclude)*.map"]).catch(() => "");
  const changes = await listChanges();
  const untracked = changes.filter((c) => c.status === "U" || c.status === "A" || c.status === "?").map((c) => c.path);
  let extra = "";
  for (const file of untracked.slice(0, 15)) {
    if (tracked.includes(`+++ b/${file}`)) continue;
    const body = await readFile(path.join(repoStore.getStore() ?? findWorkspaceRoot(), file), "utf8").catch(() => "");
    if (body.includes("\u0000")) continue;
    extra += `\n--- /dev/null\n+++ b/${file} (new file)\n${body.split("\n").slice(0, 60).map((l) => `+${l}`).join("\n")}\n`;
  }
  const diff = (tracked + extra).slice(0, DIFF_LIMIT);
  const recent = (await git(["log", "-8", "--format=%s"]).catch(() => "")).split("\n").filter(Boolean);
  return NextResponse.json({ diff, files: changes.map((c) => c.path), recent, truncated: tracked.length + extra.length > DIFF_LIMIT });
}

async function readState(dir: string) {
  {
    const changes = await listChanges();
    const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
    const counts = (await git(["rev-list", "--left-right", "--count", "@{u}...HEAD"]).catch(() => "")).trim().split(/\s+/);
    const hasUpstream = counts.length === 2;
    const behind = hasUpstream ? Number(counts[0]) || 0 : 0;
    const ahead = hasUpstream ? Number(counts[1]) || 0 : 0;
    const branches = await listBranches().catch(() => [] as string[]);
    const repos = await discoverRepos();
    const repo = repos.find((r) => r.path === dir || path.resolve(findWorkspaceRoot(), r.path) === dir)?.path ?? "";
    return NextResponse.json({ branch, changes, suggestion: suggestMessage(changes), ahead, behind, hasUpstream, branches, history: await listHistory(), repos, repo });
  }
}

export async function POST(request: NextRequest) {
  const denied = await unauthorized(request);
  if (denied) return denied;
  try {
    const body = (await request.json()) as { message?: unknown; paths?: unknown; action?: unknown; branch?: unknown; repo?: unknown; path?: unknown };
    if (body.action === "add-repo" || body.action === "remove-repo") return await editExtras(body.action, body.path);
    const dir = await resolveRepo(body.repo);
    return await repoStore.run(dir, () => postInRepo(body));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

async function editExtras(action: string, target: unknown) {
  if (typeof target !== "string" || !path.isAbsolute(target)) return NextResponse.json({ error: "Path tidak valid" }, { status: 400 });
  const dir = path.resolve(target);
  const extras = await readExtras();
  if (action === "remove-repo") {
    await writeExtras(extras.filter((d) => d !== dir));
    return NextResponse.json({ ok: true });
  }
  await browseFolders(dir); // validates the folder is inside home and readable
  if (!(await isRepo(dir))) return NextResponse.json({ error: "Folder ini bukan git repository (tidak ada .git)" }, { status: 400 });
  await writeExtras([...extras, dir]);
  return NextResponse.json({ ok: true, path: dir });
}

async function fileAction(action: string, target: unknown): Promise<NextResponse> {
  if (typeof target !== "string" || !target.trim()) return NextResponse.json({ error: "Path file wajib diisi" }, { status: 400 });
  const file = target.trim();
  const abs = safeRepoFile(file);
  const changes = await listChanges();
  const entry = changes.find((c) => c.path === file);
  if (!entry) return NextResponse.json({ error: "File tidak ada di daftar perubahan" }, { status: 404 });
  if (action === "stage") {
    await git(["add", "-A", "--", file]);
    return NextResponse.json({ ok: true, message: `Staged ${path.basename(file)}` });
  }
  if (action === "unstage") {
    await git(["reset", "HEAD", "--", file]).catch(() => git(["rm", "--cached", "--", file]));
    return NextResponse.json({ ok: true, message: `Unstaged ${path.basename(file)}` });
  }
  if (action === "discard") {
    if (entry.status === "U") await unlink(abs);
    else await git(["checkout", "HEAD", "--", file]).catch(() => git(["restore", "--staged", "--worktree", "--", file]));
    return NextResponse.json({ ok: true, message: `Perubahan ${path.basename(file)} dibatalkan` });
  }
  if (action === "approve") {
    // Approve means staging the approved file changes into the git index
    await git(["add", "-A", "--", file]);
    return NextResponse.json({ ok: true, message: `Disetujui: ${path.basename(file)}` });
  }
  if (action === "reject") {
    // Reject means discarding changes and restoring original file
    if (entry.status === "U") await unlink(abs);
    else await git(["checkout", "HEAD", "--", file]).catch(() => git(["restore", "--staged", "--worktree", "--", file]));
    return NextResponse.json({ ok: true, message: `Ditolak & dipulihkan: ${path.basename(file)}` });
  }
  return NextResponse.json({ error: `Aksi tidak dikenal: ${action}` }, { status: 400 });
}

async function postInRepo(body: { message?: unknown; paths?: unknown; action?: unknown; branch?: unknown; path?: unknown }) {
  try {
    if (body.action === "stage" || body.action === "unstage" || body.action === "discard" || body.action === "approve" || body.action === "reject") {
      return await fileAction(body.action, body.path);
    }
    if (typeof body.action === "string") return await gitAction(body.action, body);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) return NextResponse.json({ error: "Commit message is required" }, { status: 400 });
    const allChanges = await listChanges();
    const known = new Set(allChanges.map((c) => c.path));
    const stagedPaths = allChanges.filter((c) => c.staged).map((c) => c.path);
    const requested = Array.isArray(body.paths)
      ? body.paths.filter((p): p is string => typeof p === "string")
      : (stagedPaths.length > 0 ? stagedPaths : [...known]);
    const paths = requested.filter((p) => known.has(p));
    if (paths.length === 0) return NextResponse.json({ error: "Nothing to commit" }, { status: 400 });
    await git(["add", "-A", "--", ...paths]);
    await git(["commit", "-m", message, "--", ...paths]);
    const hash = (await git(["rev-parse", "--short", "HEAD"])).trim();
    return NextResponse.json({ ok: true, hash, committed: paths.length });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
