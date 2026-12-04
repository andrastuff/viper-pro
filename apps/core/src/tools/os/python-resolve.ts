import fs from "node:fs/promises";
import path from "node:path";
import { appRoot } from "../../config/app-root.js";
import { readManifest } from "../../python/manifest.js";
import { projectId } from "../../python/paths.js";

export interface ResolvedPython {
  readonly python: string;
  readonly source: "project_venv" | "managed" | "system";
  readonly project?: string;
  readonly skipped?: string;
}

export interface PythonResolveOptions {
  readonly cwd: string;
  readonly pythonProject?: string | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly pythonCatalogDir?: string | undefined;
}

interface ManagedEntry extends ResolvedPython {
  readonly createdAt: number;
}

const PYTEST_PKG_RE = /^pytest==/i;
const MAX_MANAGED_SCAN = 200;

function isFile(filePath: string): Promise<boolean> {
  return fs.stat(filePath).then(s => s.isFile(), () => false);
}

export function venvPythonPath(envDir: string): string {
  const sub = process.platform === "win32" ? path.join("Scripts", "python.exe") : path.join("bin", "python");
  return path.join(envDir, sub);
}

export function slugifyProject(name: string): string | undefined {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z0-9]+|[-_]+$/g, "").slice(0, 48);
  return /^[a-z0-9][a-z0-9_-]{0,47}$/.test(slug) ? slug : undefined;
}

export function resolveCatalogDir(options: Pick<PythonResolveOptions, "workspaceRoot" | "pythonCatalogDir">): string {
  if (options.pythonCatalogDir) return path.resolve(options.pythonCatalogDir);
  const root = options.workspaceRoot ? path.resolve(options.workspaceRoot) : appRoot();
  return path.join(root, ".viper", "python", "native");
}

async function readManagedEntry(catalogDir: string, project: string, requirePytest: boolean): Promise<ManagedEntry | undefined> {
  const validProject = projectId(project);
  const projectDir = path.join(catalogDir, validProject);
  const manifest = await readManifest(projectDir).catch(() => undefined);
  if (!manifest || manifest.project !== validProject || manifest.backend !== "native") return undefined;
  if (requirePytest && !manifest.resolved.some(pkg => PYTEST_PKG_RE.test(pkg))) return undefined;
  const python = venvPythonPath(path.join(projectDir, manifest.generation));
  if (!await isFile(python)) return undefined;
  return { python, source: "managed", project: manifest.project, createdAt: manifest.createdAt };
}

/**
 * Resolves Python for os_project_check: explicit pythonProject -> project-local .venv -> slug-matched managed env -> system Python.
 * Never uses Viper's own internal .venv for user projects.
 */
export async function resolvePrimaryPython(options: PythonResolveOptions): Promise<ResolvedPython> {
  const catalog = resolveCatalogDir(options);
  if (options.pythonProject) {
    const valid = (() => { try { return projectId(options.pythonProject!); } catch { return undefined; } })();
    if (!valid) return { python: "", source: "managed", skipped: `invalid pythonProject: ${options.pythonProject}` };
    const found = await readManagedEntry(catalog, valid, false);
    return found ?? { python: "", source: "managed", project: valid, skipped: `managed python environment '${valid}' is not prepared` };
  }
  const local = venvPythonPath(path.join(options.cwd, ".venv"));
  if (await isFile(local)) return { python: local, source: "project_venv" };
  const slug = slugifyProject(path.basename(path.resolve(options.cwd)));
  if (slug) {
    const matched = await readManagedEntry(catalog, slug, true);
    if (matched) return matched;
  }
  return { python: process.platform === "win32" ? "python" : "python3", source: "system" };
}

/**
 * Fallback after system Python lacks pytest: searches validated native managed python_execute environments that have pytest installed.
 */
export async function findManagedPytestFallback(options: PythonResolveOptions): Promise<ResolvedPython | undefined> {
  if (options.pythonProject) return undefined;
  const catalog = resolveCatalogDir(options);
  const stream = await fs.opendir(catalog).catch(() => undefined);
  if (!stream) return undefined;
  const candidates: ManagedEntry[] = [];
  let scanned = 0;
  for await (const entry of stream) {
    if (++scanned > MAX_MANAGED_SCAN) break;
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const item = await readManagedEntry(catalog, entry.name, true).catch(() => undefined);
    if (item) candidates.push(item);
  }
  if (!candidates.length) return undefined;
  const hint = slugifyProject(path.basename(path.resolve(options.cwd)));
  candidates.sort((a, b) => {
    const aHit = hint && a.project ? Number(a.project.includes(hint) || hint.includes(a.project)) : 0;
    const bHit = hint && b.project ? Number(b.project.includes(hint) || hint.includes(b.project)) : 0;
    return bHit !== aHit ? bHit - aHit : b.createdAt - a.createdAt;
  });
  return candidates[0];
}
