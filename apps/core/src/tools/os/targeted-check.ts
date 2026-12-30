import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { projectCheck, type CheckKind, type Diagnostic, type ProjectCheckOptions } from "./project-check.js";

const CODE_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;
const TEST_FILE = /\.(?:test|spec)\.(?:[cm]?[tj]sx?)$/i;
const TEST_BATCH = 12;
const ORIGINAL_WINDOW = 120;
const SCAN_BUDGET_MS = 150;
const PY_EXT = /\.py$/i;
const PY_TEST_FILE = /^(?:test_.*|.*_test)\.py$/i;
const PY_SKIP_DIRS = new Set(["node_modules", ".git", ".venv", "__pycache__", ".viper", ".pytest-agent-tmp", ".pytest_cache"]);

export interface TargetedPlan {
  readonly cwd: string;
  readonly dirtyFiles: readonly string[];
  readonly checks: readonly CheckKind[];
  readonly tests: readonly string[];
}

async function exists(file: string): Promise<boolean> {
  return fs.stat(file).then(s => s.isFile(), () => false);
}

async function findPackageRoot(startDir: string, stopRoot: string): Promise<string | undefined> {
  let current = path.resolve(startDir);
  const boundary = path.resolve(stopRoot);
  while (current.startsWith(boundary)) {
    if (await exists(path.join(current, "tsconfig.json"))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

async function collectTestCandidates(pkgRoot: string): Promise<string[]> {
  const candidates: string[] = [];
  for (const dirName of ["tests", "test", "src"]) {
    const dir = path.join(pkgRoot, dirName);
    const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !TEST_FILE.test(entry.name)) continue;
      const parent = "parentPath" in entry ? String(entry.parentPath) : dir;
      candidates.push(path.relative(pkgRoot, path.join(parent, entry.name)).replace(/\\/g, "/"));
    }
  }
  return candidates;
}

const escapeReg = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function stemPattern(stem: string): RegExp {
  return new RegExp(`(?:^|[/_.'"\\\\-])${escapeReg(stem)}(?:[._'"/\\\\-]|$)`, "i");
}

// Bound reads even for generated fixtures. An unreadable test can still match by name.
async function testPrefix(file: string): Promise<string> {
  const handle = await fs.open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(64 * 1024));
    return buffer.toString("utf8", 0, bytesRead);
  } finally { await handle.close(); }
}

// Compare paths without resolving modules on disk: an importer of a deleted file still matters.
function importsDirty(file: string, text: string, modules: ReadonlySet<string>): boolean {
  return ts.preProcessFile(text, true, true).importedFiles.some(({ fileName }) => {
    if (!fileName.startsWith(".")) return false;
    const target = canonicalPath(path.resolve(path.dirname(file), fileName));
    return modules.has(target.replace(CODE_EXT, "")) ||
      (!CODE_EXT.test(target) && modules.has(path.join(target, "index")));
  });
}

async function matchRelatedTests(pkgRoot: string, dirty: readonly string[]): Promise<string[]> {
  const files = new Set(dirty.filter(f => CODE_EXT.test(f)).map(canonicalPath));
  if (!files.size) return [];
  const modules = new Set([...files].map(file => file.replace(CODE_EXT, "")));
  const stems = [...new Set([...modules].map(file => path.basename(file).replace(/\.test$/, "")))];
  const patterns = stems.filter(stem => stem.length >= 3 && stem !== "index").map(stemPattern);
  // Short names and directory imports need parsing even when the old text heuristic misses.
  const scanAll = patterns.length !== stems.length;
  const deadline = performance.now() + SCAN_BUDGET_MS;
  const candidates = await collectTestCandidates(pkgRoot);
  const edited = candidates.filter(rel => files.has(canonicalPath(path.join(pkgRoot, rel))));
  const direct: string[] = [], fallback: string[] = [];
  // Keep the original 120-candidate window even on a slow disk. Rank in directory order, never I/O order.
  for (let i = 0; i < candidates.length && edited.length + direct.length < 6; i += TEST_BATCH) {
    if (i >= ORIGINAL_WINDOW && performance.now() >= deadline) break;
    const batch = candidates.slice(i, i + TEST_BATCH).filter(rel => !edited.includes(rel));
    const texts = await Promise.all(batch.map(rel => testPrefix(path.join(pkgRoot, rel)).catch(() => "")));
    batch.forEach((rel, j) => {
      const text = texts[j]!;
      const matched = patterns.some(re => re.test(text));
      if ((matched || scanAll) && importsDirty(path.join(pkgRoot, rel), text, modules)) direct.push(rel);
      else if (matched || patterns.some(re => re.test(rel))) fallback.push(rel);
    });
  }
  return [...edited, ...direct, ...fallback].slice(0, 6);
}

async function resolvePackageCwd(cwd: string, dirtyFiles: readonly string[]): Promise<string> {
  if (await exists(path.join(cwd, "tsconfig.json"))) return cwd;
  for (const file of dirtyFiles) {
    const found = await findPackageRoot(path.dirname(path.resolve(cwd, file)), cwd);
    if (found) return found;
  }
  return cwd;
}

async function collectPythonTests(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const base of [".", "tests", "test"]) {
    const dir = path.join(root, base);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || PY_SKIP_DIRS.has(entry.name) || !PY_TEST_FILE.test(entry.name)) continue;
      out.push(base === "." ? entry.name : `${base}/${entry.name}`);
      if (out.length >= 20) return out;
    }
  }
  return out;
}

async function matchRelatedPythonTests(root: string, dirty: readonly string[]): Promise<string[]> {
  const candidates = await collectPythonTests(root);
  if (!candidates.length) return [];
  const stems = [...new Set(dirty.filter(f => PY_EXT.test(f)).map(f => path.basename(f, ".py").replace(/^test_|_test$/g, "")))]
    .filter(stem => stem.length >= 2);
  if (!stems.length) return candidates.slice(0, 6);
  const patterns = stems.map(stemPattern);
  const matched = candidates.filter(rel => patterns.some(re => re.test(rel)));
  return (matched.length ? matched : candidates).slice(0, 6);
}

/**
 * Infers the nearest tsconfig package root (or Python pytest target) and related unit tests for modified dirty files.
 */
export async function resolveTargetedChecks(cwd: string, dirtyFiles: readonly string[]): Promise<TargetedPlan> {
  const paths = dirtyFiles.map(file => path.resolve(cwd, file.replace(/\\/g, "/")));
  const pkgRoot = await resolvePackageCwd(cwd, paths);
  if (!await exists(path.join(pkgRoot, "tsconfig.json")) && dirtyFiles.some(f => PY_EXT.test(f))) {
    return { cwd, dirtyFiles, checks: ["pytest"], tests: await matchRelatedPythonTests(cwd, dirtyFiles) };
  }
  const tests = await matchRelatedTests(pkgRoot, paths);
  const hasVitest = await exists(path.join(pkgRoot, "node_modules/vitest/vitest.mjs"));
  const checks: CheckKind[] = ["typecheck"];
  if (tests.length > 0) checks.push(hasVitest ? "vitest" : "test");
  return { cwd: pkgRoot, dirtyFiles, checks, tests };
}

function canonicalPath(file: string): string {
  const resolved = path.resolve(file);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function classifyDiagnostics(checks: readonly Record<string, unknown>[], dirtyAbsSet: ReadonlySet<string>, baseCwd: string) {
  const crossFile: Diagnostic[] = [];
  for (const check of checks) {
    const diags = Array.isArray(check.diagnostics) ? check.diagnostics as Diagnostic[] : [];
    for (const d of diags) {
      if (!dirtyAbsSet.has(canonicalPath(path.resolve(baseCwd, d.file)))) crossFile.push(d);
    }
  }
  return crossFile.slice(0, 20);
}

/**
 * Runs os_project_check with smart package/test auto-targeting when checks/tests are omitted and dirty files exist.
 */
export async function targetedProjectCheck(options: ProjectCheckOptions, dirtyFiles: readonly string[]) {
  if (options.checks?.length || options.tests?.length || options.scripts?.length || !dirtyFiles.length) {
    return projectCheck(options);
  }
  const plan = await resolveTargetedChecks(options.cwd, dirtyFiles);
  const result = await projectCheck({
    ...options,
    cwd: plan.cwd,
    checks: plan.checks,
    ...(plan.tests.length ? { tests: plan.tests } : {}),
  });
  const dirtyAbsSet = new Set(dirtyFiles.map(f => canonicalPath(path.resolve(options.cwd, f))));
  const crossFileDiagnostics = classifyDiagnostics(result.checks, dirtyAbsSet, plan.cwd);
  return {
    ...result,
    targetedFromDirtyFiles: dirtyFiles.slice(0, 12),
    ...(crossFileDiagnostics.length ? { crossFileDiagnostics } : {}),
  };
}
