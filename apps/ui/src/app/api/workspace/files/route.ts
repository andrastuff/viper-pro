import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isInsideWorkspace, isSensitivePath } from "@/lib/workspace-path";
import { requireWorkspaceAccess } from "@/lib/auth/route-guard";

const execFileAsync = promisify(execFile);

function findWorkspaceRoot(): string {
  let cur = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(cur, "pnpm-workspace.yaml")) || fs.existsSync(path.join(cur, ".git"))) {
      return cur;
    }
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return process.cwd();
}

/** The committed (git HEAD) text of a file, used as the diff baseline. Untracked files have an empty baseline. */
async function headVersion(root: string, resolved: string) {
  const rel = path.relative(root, resolved).split(path.sep).join("/");
  if (!rel || rel.startsWith("..")) return NextResponse.json({ ok: false, error: "Jalur tidak valid" }, { status: 400 });
  try {
    const { stdout } = await execFileAsync("git", ["show", `HEAD:${rel}`], { cwd: root, maxBuffer: 4 * 1024 * 1024 });
    return NextResponse.json({ ok: true, tracked: true, content: stdout });
  } catch {
    return NextResponse.json({ ok: true, tracked: false, content: "" });
  }
}

const sensitiveRefused = () => NextResponse.json({ ok: false, error: "Berkas sensitif (rahasia, kunci, internal git/Viper) tidak dapat dibuka atau diubah dari editor." }, { status: 403 });

export async function GET(request: Request) {
  const denied = await requireWorkspaceAccess(request);
  if (denied) return denied;
  const root = findWorkspaceRoot();
  const url = new URL(request.url);
  const relPath = url.searchParams.get("path") ?? "";
  const resolved = path.resolve(root, relPath);

  if (!isInsideWorkspace(resolved, root)) {
    return NextResponse.json({ ok: false, error: "Akses di luar workspace ditolak" }, { status: 403 });
  }

  if (isSensitivePath(path.relative(root, resolved))) return sensitiveRefused();

  if (url.searchParams.get("base") === "head") return headVersion(root, resolved);

  if (!fs.existsSync(resolved)) {
    return NextResponse.json({ ok: false, error: "File tidak ditemukan" }, { status: 404 });
  }

  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    try {
      const entries = fs.readdirSync(resolved, { withFileTypes: true });
      const items = entries
        .filter((e) => !e.name.startsWith(".git") && e.name !== "node_modules" && e.name !== "dist" && e.name !== ".next")
        .slice(0, 150)
        .map((e) => ({
          name: e.name,
          path: path.relative(root, path.join(resolved, e.name)),
          isDirectory: e.isDirectory(),
        }));
      return NextResponse.json({ ok: true, isDirectory: true, items });
    } catch (err: unknown) {
      return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
    }
  }

  // Read file (max 2MB for browser editing)
  if (stat.size > 2 * 1024 * 1024) {
    return NextResponse.json({ ok: false, error: "File terlalu besar untuk editor browser (>2MB)" }, { status: 413 });
  }

  try {
    const content = fs.readFileSync(resolved, "utf8");
    const sha256 = crypto.createHash("sha256").update(content).digest("hex");
    return NextResponse.json({
      ok: true,
      isDirectory: false,
      path: path.relative(root, resolved),
      content,
      size: stat.size,
      sha256,
      mtime: stat.mtimeMs,
    });
  } catch (err: unknown) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = await requireWorkspaceAccess(request);
  if (denied) return denied;
  const root = findWorkspaceRoot();
  try {
    const body = (await request.json()) as { path?: string; content?: string };
    const relPath = body.path?.trim();
    if (!relPath) {
      return NextResponse.json({ ok: false, error: "Parameter 'path' wajib diisi" }, { status: 400 });
    }
    if (typeof body.content !== "string") {
      return NextResponse.json({ ok: false, error: "Parameter 'content' wajib berupa string" }, { status: 400 });
    }

    const resolved = path.resolve(root, relPath);
    if (!isInsideWorkspace(resolved, root)) {
      return NextResponse.json({ ok: false, error: "Akses di luar workspace ditolak" }, { status: 403 });
    }
    if (isSensitivePath(path.relative(root, resolved))) return sensitiveRefused();

    // Atomic write via temp file
    const dir = path.dirname(resolved);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const tmpPath = `${resolved}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    fs.writeFileSync(tmpPath, body.content, "utf8");
    fs.renameSync(tmpPath, resolved);

    const sha256 = crypto.createHash("sha256").update(body.content).digest("hex");
    return NextResponse.json({
      ok: true,
      path: path.relative(root, resolved),
      bytes: Buffer.byteLength(body.content, "utf8"),
      sha256,
    });
  } catch (err: unknown) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
