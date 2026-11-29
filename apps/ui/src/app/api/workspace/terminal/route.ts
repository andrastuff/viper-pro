import { NextResponse } from "next/server";
import { exec } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isInsideWorkspace } from "@/lib/workspace-path";
import { requireWorkspaceAccess } from "@/lib/auth/route-guard";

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

export async function POST(request: Request) {
  const denied = await requireWorkspaceAccess(request);
  if (denied) return denied;
  const root = findWorkspaceRoot();
  try {
    const body = (await request.json()) as { command?: string; cwd?: string; timeoutMs?: number };
    const command = body.command?.trim();
    if (!command) {
      return NextResponse.json({ ok: false, error: "Command cannot be empty" }, { status: 400 });
    }

    const targetCwd = body.cwd ? path.resolve(root, body.cwd) : root;
    if (!isInsideWorkspace(targetCwd, root)) {
      return NextResponse.json({ ok: false, error: "Target directory outside workspace" }, { status: 403 });
    }

    const timeout = Math.min(Math.max(body.timeoutMs ?? 15000, 1000), 30000);
    const start = Date.now();

    return await new Promise<NextResponse>((resolve) => {
      exec(
        command,
        {
          cwd: targetCwd,
          timeout,
          maxBuffer: 1024 * 1024,
          env: {
            ...process.env,
            PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            NODE_ENV: "development",
          },
        },
        (error, stdout, stderr) => {
          const durationMs = Date.now() - start;
          const exitCode = error ? (error.code ?? 1) : 0;
          resolve(
            NextResponse.json({
              ok: !error || exitCode === 0,
              stdout: String(stdout ?? ""),
              stderr: String(stderr ?? ""),
              exitCode: typeof exitCode === "number" ? exitCode : 1,
              durationMs,
              timedOut: error?.killed ?? false,
            }),
          );
        },
      );
    });
  } catch (err: unknown) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
