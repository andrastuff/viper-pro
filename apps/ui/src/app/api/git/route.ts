import { NextResponse, type NextRequest } from "next/server";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { standaloneAuth } from "@/lib/auth/session";
import { sessionToken } from "@/lib/auth/session-cookie";

const run = promisify(execFile);

export interface GitChange {
  readonly path: string;
  /** M modified, A added, D deleted, R renamed, U untracked. */
  readonly status: string;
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

async function git(args: readonly string[]): Promise<string> {
  const { stdout } = await run("git", [...args], { cwd: findWorkspaceRoot(), maxBuffer: 8 * 1024 * 1024 });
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
    changes.push({ path: file, status: statusLetter(xy), additions: c?.a ?? 0, deletions: c?.d ?? 0 });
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

function unauthorized(request: NextRequest) {
  return standaloneAuth() && !sessionToken(request.cookies)
    ? NextResponse.json({ error: "Unauthenticated" }, { status: 401 })
    : null;
}

export async function GET(request: NextRequest) {
  const denied = unauthorized(request);
  if (denied) return denied;
  try {
    const changes = await listChanges();
    const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
    return NextResponse.json({ branch, changes, suggestion: suggestMessage(changes) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const denied = unauthorized(request);
  if (denied) return denied;
  try {
    const body = (await request.json()) as { message?: unknown; paths?: unknown };
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) return NextResponse.json({ error: "Commit message is required" }, { status: 400 });
    const known = new Set((await listChanges()).map((c) => c.path));
    const requested = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === "string") : [...known];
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
