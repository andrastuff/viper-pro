import { NextResponse } from "next/server";
import { exec } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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

export interface DiagnosticIssue {
  readonly file: string;
  readonly line: number;
  readonly col: number;
  readonly message: string;
  readonly severity: "error" | "warning" | "info";
  readonly code?: string;
  readonly source: "typecheck" | "lint" | "test";
}

function parseTypecheckOutput(output: string): DiagnosticIssue[] {
  const issues: DiagnosticIssue[] = [];
  const lines = output.split("\n");
  const re = /^([^(\s]+)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)$/;

  for (const line of lines) {
    const trimmed = line.trim();
    const match = re.exec(trimmed);
    if (match) {
      issues.push({
        file: match[1],
        line: parseInt(match[2], 10),
        col: parseInt(match[3], 10),
        severity: match[4] === "error" ? "error" : "warning",
        code: match[5],
        message: match[6],
        source: "typecheck",
      });
    }
  }
  return issues;
}

export async function POST(request: Request) {
  const denied = await requireWorkspaceAccess(request);
  if (denied) return denied;
  const root = findWorkspaceRoot();
  try {
    const body = (await request.json().catch(() => ({}))) as { target?: string };
    const target = body.target ?? "typecheck";
    const start = Date.now();

    const cmd =
      target === "typecheck"
        ? "pnpm -r exec tsc --noEmit"
        : target === "lint"
          ? "pnpm -r exec eslint . --max-warnings=50"
          : "pnpm -r exec vitest run --passWithNoTests";

    return await new Promise<NextResponse>((resolve) => {
      exec(
        cmd,
        {
          cwd: root,
          timeout: 45000,
          maxBuffer: 2 * 1024 * 1024,
          env: {
            ...process.env,
            PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
          },
        },
        (error, stdout, stderr) => {
          const combined = `${stdout}\n${stderr}`;
          const issues = parseTypecheckOutput(combined);
          const errorsCount = issues.filter((i) => i.severity === "error").length;
          const warningsCount = issues.filter((i) => i.severity === "warning").length;

          const durationMs = Date.now() - start;
          resolve(
            NextResponse.json({
              ok: !error && errorsCount === 0,
              target,
              issues,
              summary: {
                errors: errorsCount,
                warnings: warningsCount,
                exitCode: error ? (error.code ?? 1) : 0,
              },
              durationMs,
              rawOutput: combined.slice(0, 5000),
            }),
          );
        },
      );
    });
  } catch (err: unknown) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
