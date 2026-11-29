import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { parseMarkdownChecklist, formatPlanToMarkdown } from "@/lib/chat/plan";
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

export interface PlanTaskItem {
  id: string;
  project: string;
  task: string;
  goal: string;
  status: "planned" | "working" | "blocked" | "done";
  completed: string[];
  next: string[];
  blockers: string[];
  updatedAt?: string;
}

/** Names under projects/ that the root package name could refer to (e.g. "viper-pro-monorepo" -> "viper-pro"). */
function packageProjectCandidates(root: string): string[] {
  try {
    const pkgPath = path.join(root, "package.json");
    if (!fs.existsSync(pkgPath)) return [];
    const name = String(JSON.parse(fs.readFileSync(pkgPath, "utf-8")).name ?? "").replace(/^@[^/]+\//, "");
    return name ? [name, name.replace(/-(monorepo|root|workspace)$/, "")] : [];
  } catch {
    return [];
  }
}

/**
 * Which project's plans to show. An explicit `project` (or the active repo's folder name) is honoured even when it has no plans yet.
 * Without one, the root package name is only used when a project of that name exists; otherwise every project is listed instead of nothing.
 */
function resolveTargetProject(root: string, projectsDir: string, project: string | null, activeRepo: string | null): string | null {
  if (project) return project;
  if (activeRepo) return path.basename(activeRepo);
  return packageProjectCandidates(root).find((name) => fs.existsSync(path.join(projectsDir, name))) ?? null;
}

export async function GET(request: Request) {
  const denied = await requireWorkspaceAccess(request);
  if (denied) return denied;
  try {
    const root = findWorkspaceRoot();
    const url = new URL(request.url);
    const filterProject = url.searchParams.get("project");
    const activeRepo = url.searchParams.get("repo");
    const projectsDir = path.join(root, "projects");

    const targetProject = resolveTargetProject(root, projectsDir, filterProject, activeRepo);

    const plans: PlanTaskItem[] = [];

    if (fs.existsSync(projectsDir)) {
      const projectDirs = fs.readdirSync(projectsDir, { withFileTypes: true });
      for (const pDir of projectDirs) {
        if (!pDir.isDirectory() || pDir.name.startsWith(".")) continue;
        if (targetProject && pDir.name !== targetProject) continue;

        const tasksDir = path.join(projectsDir, pDir.name, "tasks");
        if (!fs.existsSync(tasksDir)) continue;

        const taskDirs = fs.readdirSync(tasksDir, { withFileTypes: true });
        for (const tDir of taskDirs) {
          if (!tDir.isDirectory() || tDir.name.startsWith(".")) continue;
          const progressMd = path.join(tasksDir, tDir.name, "PROGRESS.md");
          if (!fs.existsSync(progressMd)) continue;

          try {
            const content = fs.readFileSync(progressMd, "utf8");
            const stat = fs.statSync(progressMd);
            const jsonMatch = content.match(/\{[\s\S]*\}/);
            let parsedJson: any = null;
            if (jsonMatch) {
              try {
                parsedJson = JSON.parse(jsonMatch[0]);
              } catch {
                // ignore
              }
            }

            if (parsedJson && parsedJson.goal) {
              plans.push({
                id: `${pDir.name}/${tDir.name}`,
                project: pDir.name,
                task: tDir.name,
                goal: String(parsedJson.goal || tDir.name),
                status: parsedJson.status || "planned",
                completed: Array.isArray(parsedJson.completed) ? parsedJson.completed : [],
                next: Array.isArray(parsedJson.next) ? parsedJson.next : [],
                blockers: Array.isArray(parsedJson.blockers) ? parsedJson.blockers : [],
                updatedAt: stat.mtime.toISOString(),
              });
            } else {
              const parsedMd = parseMarkdownChecklist(content);
              plans.push({
                id: `${pDir.name}/${tDir.name}`,
                project: pDir.name,
                task: tDir.name,
                goal: parsedMd.title || tDir.name,
                status: "planned",
                completed: parsedMd.completed,
                next: parsedMd.next,
                blockers: [],
                updatedAt: stat.mtime.toISOString(),
              });
            }
          } catch {
            // ignore bad task file
          }
        }
      }
    }

    plans.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))); // most recently touched first
    return NextResponse.json({ ok: true, plans });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = await requireWorkspaceAccess(request);
  if (denied) return denied;
  try {
    const root = findWorkspaceRoot();
    const body = await request.json();
    const { project, task, goal, status, completed, next, blockers } = body;

    if (!project || !task) {
      return NextResponse.json({ ok: false, error: "Project and task slug are required" }, { status: 400 });
    }

    const taskDir = path.join(root, "projects", String(project), "tasks", String(task));
    fs.mkdirSync(taskDir, { recursive: true });

    const progressMd = path.join(taskDir, "PROGRESS.md");
    const payload = {
      goal: goal || task,
      status: status || "planned",
      completed: Array.isArray(completed) ? completed : [],
      next: Array.isArray(next) ? next : [],
      blockers: Array.isArray(blockers) ? blockers : [],
      evidence: [],
    };

    const mdContent = `# Project progress: ${project} / ${task}\n\n` +
      `Built-in Dev Planner sync.\n\n` +
      JSON.stringify(payload, null, 2) + "\n\n" +
      formatPlanToMarkdown({
        goal: payload.goal,
        status: payload.status,
        completed: payload.completed,
        next: payload.next,
        blockers: payload.blockers,
      });

    fs.writeFileSync(progressMd, mdContent, "utf8");

    return NextResponse.json({ ok: true, updated: payload });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
