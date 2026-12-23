import { PYTEST_MISSING } from "./check-outcome.js";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { executeProgram } from "./shell.js";
import { DetailedToolError } from "./tool-error.js";
import { TOOL_TIMEOUT_MAX_MS } from "../../config/limits.js";
import { workspacePath } from "./workspace.js";
import { parseEslint, parsePytest, parseVitest } from "./project-check-parsers.js";
import { findManagedPytestFallback, resolvePrimaryPython, type ResolvedPython } from "./python-resolve.js";
import { beforeTypecheck, checkedTypecheckFiles, CHECK_COVERAGE } from "./revision-verification.js";

/**
 * Structured verify step for the self-healing loop (edit -> check -> fix/rollback).
 * Supports TypeScript, node:test, pytest, vitest, eslint lint, and npm scripts.
 */
export interface Diagnostic { readonly file: string; readonly line: number; readonly column: number; readonly code: string; readonly message: string }
export interface TestFailure { readonly name: string; readonly detail: string }
export type CheckKind = "typecheck" | "test" | "script" | "pytest" | "vitest" | "lint";
export interface ProjectCheckOptions {
  readonly cwd: string; readonly checks?: readonly CheckKind[] | undefined;
  readonly tests?: readonly string[] | undefined; readonly scripts?: readonly string[] | undefined;
  readonly tsconfig?: string | undefined; readonly pythonProject?: string | undefined;
  readonly workspaceRoot?: string | undefined; readonly pythonCatalogDir?: string | undefined;
  readonly timeoutMs?: number | undefined; readonly signal?: AbortSignal | undefined;
}

const VALID_CHECKS: readonly CheckKind[] = ["typecheck", "test", "script", "pytest", "vitest", "lint"];
const TSC_LINE = /^(.+?)\((\d+),(\d+)\): (?:error|warning) (TS\d+): (.*)$/;

export function parseTsc(output: string, limit = 60): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = TSC_LINE.exec(line.trim());
    if (match) { found.push({ file: match[1]!.replace(/\\/g, "/"), line: Number(match[2]), column: Number(match[3]), code: match[4]!, message: match[5]!.slice(0, 400) }); continue; }
    const last = found.at(-1);
    if (last && /^\s{2,}\S/.test(line) && last.message.length < 600) found[found.length - 1] = { ...last, message: (last.message + " " + line.trim()).slice(0, 600) };
  }
  return found.slice(0, limit);
}

export function parseTap(output: string, limit = 25) {
  const lines = output.split(/\r?\n/); const failures: TestFailure[] = []; const summary: Record<string, number> = {};
  for (let i = 0; i < lines.length; i++) {
    const stat = /^# (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) ([\d.]+)/.exec(lines[i]!);
    if (stat) { summary[stat[1]!] = Number(stat[2]); continue; }
    const failed = /^(\s*)not ok \d+ - (.*)$/.exec(lines[i]!);
    if (!failed || failures.length >= limit) continue;
    failures.push({ name: failed[2]!.slice(0, 200), detail: tapDetail(lines, i, failed[1]!.length) });
  }
  return { summary, failures };
}

function tapDetail(lines: string[], i: number, indent: number) {
  const detail: string[] = [];
  for (let j = i + 1; j < lines.length && detail.length < 14; j++) {
    const next = lines[j]!; if (/^\s*(not )?ok \d+ - /.test(next) && next.search(/\S/) <= indent) break;
    if (/^\s*(error|code|expected|actual|operator|location|failureType|stack):|^\s{4,}\S/.test(next)) detail.push(next.trim());
  }
  return detail.join("\n").slice(0, 1500);
}

async function inside(root: string, relative: string) {
  const resolved = path.resolve(root, relative); const rel = path.relative(root, resolved);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new DetailedToolError("Invalid project_check path", `Path must stay inside cwd: ${relative}`);
  return workspacePath(root, resolved);
}

const tail = (text: string, size = 2000) => text.length > size ? "...(clipped)\n" + text.slice(-size) : text;
type Runner = (exe: string, args: string[]) => ReturnType<typeof executeProgram>;

export async function projectCheck(options: ProjectCheckOptions) {
  const cwd = options.cwd; const timeoutMs = Math.min(options.timeoutMs ?? 300000, TOOL_TIMEOUT_MAX_MS);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error("Invalid project check timeout");
  const checks = selectedChecks(options);
  const deadline = Date.now() + timeoutMs;
  const run: Runner = (exe, args) => {
    options.signal?.throwIfAborted(); const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Project check timeout exceeded");
    return executeProgram(exe, args, { cwd, timeoutMs: remaining, maxBufferBytes: 65536, ...(options.signal ? { signal: options.signal } : {}) });
  };
  const results: Record<string, unknown>[] = [];
  for (const check of checks) results.push(...await runCheck(check, options, run));
  return { ok: results.length > 0 && results.every(result => result.ok === true), cwd, checks: results };
}

function selectedChecks(options: ProjectCheckOptions): readonly CheckKind[] {
  const checks = options.checks ?? (options.tests?.length ? ["typecheck", "test"] : ["typecheck"]);
  if (!checks.length || checks.some(check => !VALID_CHECKS.includes(check))) throw new Error("Invalid project checks");
  return checks;
}

/** npm sits next to node.exe on Windows and in ../lib on Linux/macOS; a service has no npm_execpath to fall back on. */
function npmPath() {
  if (process.env.npm_execpath && /\.(c|m)?js$/.test(process.env.npm_execpath)) return process.env.npm_execpath;
  const bin = path.dirname(process.execPath);
  const beside = path.join(bin, "node_modules/npm/bin/npm-cli.js");
  const unix = path.join(bin, "../lib/node_modules/npm/bin/npm-cli.js");
  return !existsSync(beside) && existsSync(unix) ? unix : beside;
}

function outcome(r: Awaited<ReturnType<Runner>>) {
  return { ok: r.exitCode === 0 && !r.timedOut && !r.cancelled && !r.truncated, exitCode: r.exitCode,
    durationMs: r.durationMs, timedOut: r.timedOut, cancelled: r.cancelled ?? false, truncated: r.truncated ?? false };
}

async function runCheck(check: CheckKind, options: ProjectCheckOptions, run: Runner): Promise<Record<string, unknown>[]> {
  if (check === "typecheck") return [await checkTypes(options, run)];
  if (check === "test") return [await checkTests(options, run)];
  if (check === "pytest") return [await checkPytest(options, run)];
  if (check === "vitest") return [await checkVitest(options, run)];
  if (check === "lint") return [await checkLint(options, run)];
  return checkScripts(options, run);
}

const require = createRequire(import.meta.url);

async function resolveTscPath(cwd: string): Promise<string | undefined> {
  let dir = path.resolve(cwd);
  for (;;) {
    const candidate = path.join(dir, "node_modules", "typescript", "bin", "tsc");
    if (await fs.stat(candidate).then(s => s.isFile(), () => false)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  try {
    const bundled = require.resolve("typescript/bin/tsc");
    return await fs.stat(bundled).then(s => s.isFile(), () => false) ? bundled : undefined;
  } catch { return undefined; }
}

async function checkTypes(options: ProjectCheckOptions, run: Runner) {
  const cwd = options.cwd;
  const project = await inside(cwd, options.tsconfig ?? "tsconfig.json");
  if (!await fs.stat(project).then(s => s.isFile(), () => false)) {
    return { name: "typecheck", ok: false, skipped: `${path.relative(cwd, project)} not found in cwd` };
  }
  const tsc = await resolveTscPath(cwd);
  if (!tsc) return { name: "typecheck", ok: false, skipped: "typescript is not installed" };
  const coverage = await beforeTypecheck(project);
  const r = await run(process.execPath, [tsc, "--noEmit", "--pretty", "false", "-p", project]);
  const files = await checkedTypecheckFiles(coverage);
  const output = r.stdout + "\n" + r.stderr; const diagnostics = parseTsc(output);
  return { name: "typecheck", [CHECK_COVERAGE]: { kind: "typecheck", files }, ...outcome(r), errorCount: (output.match(/\): error TS\d+/g) ?? []).length, diagnostics,
    ...(r.exitCode !== 0 && !diagnostics.length ? { tail: tail(output) } : {}) };
}

async function resolvePaths(cwd: string, items?: readonly string[]) {
  if (!items?.length) return [];
  const files = await Promise.all(items.map(file => inside(cwd, file)));
  for (const file of files) if (!await fs.stat(file).then(() => true, () => false)) throw new DetailedToolError("Invalid project_check path", `Path not found: ${path.relative(cwd, file)}`);
  return files;
}

async function checkTests(options: ProjectCheckOptions, run: Runner) {
  if (!options.tests?.length) return testScriptFallback(options, run);
  const files = await resolvePaths(options.cwd, options.tests);
  const tsx = await fs.stat(path.join(options.cwd, "node_modules/tsx")).then(() => true, () => false);
  const r = await run(process.execPath, [...(tsx ? ["--import", "tsx"] : []), "--test", "--test-reporter=tap", ...files]);
  const parsed = parseTap(r.stdout);
  return { name: "test", [CHECK_COVERAGE]: { kind: "test", files }, ...outcome(r), summary: parsed.summary, failures: parsed.failures, ...(r.exitCode !== 0 && !parsed.failures.length ? { tail: tail(r.stdout + "\n" + r.stderr) } : {}) };
}

async function hasPackageScript(cwd: string, name: string): Promise<boolean> {
  const pkg = await fs.readFile(path.join(cwd, "package.json"), "utf8").then(text => JSON.parse(text) as { scripts?: Record<string, unknown> } | null).catch(() => undefined);
  return typeof pkg?.scripts?.[name] === "string";
}

/**
 * checks: ["test"] without files means "run this project's tests": use its own test script.
 * 2026-12-23 bench: the skip was reported as a failed command and ended correct runs as `partial`.
 * The output tail is kept on success too, so a run that executed 0 tests stays visible.
 */
async function testScriptFallback(options: ProjectCheckOptions, run: Runner): Promise<Record<string, unknown>> {
  const skipped = { name: "test", ok: false, skipped: "provide tests: [relative test file paths] (package.json has no test script)" };
  if (!await hasPackageScript(options.cwd, "test")) return skipped;
  const npm = npmPath();
  if (!await fs.stat(npm).then(() => true, () => false)) return { ...skipped, skipped: "npm CLI not resolvable from this process" };
  const r = await run(process.execPath, [npm, "run", "--silent", "test"]);
  return { name: "test", via: "npm run test", [CHECK_COVERAGE]: { kind: "script", cwd: options.cwd }, ...outcome(r), tail: tail(r.stdout + "\n" + r.stderr) };
}

type PytestRun = Awaited<ReturnType<Runner>> & { readonly missingExe?: boolean };

async function runPytestWith(run: Runner, python: string, files: readonly string[]): Promise<PytestRun> {
  try {
    return await run(python, ["-m", "pytest", "-q", "--tb=short", ...files]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { command: python, exitCode: 127, stdout: "", stderr: "python executable not found", durationMs: 0, timedOut: false, truncated: false, missingExe: true };
    }
    throw error;
  }
}

function isMissingPytest(r: PytestRun, output: string): boolean {
  return Boolean(r.missingExe) || /No module named pytest|Python was not found/i.test(output);
}

async function resolveAndRunPytest(options: ProjectCheckOptions, run: Runner, files: readonly string[]) {
  let chosen: ResolvedPython = await resolvePrimaryPython(options);
  if (chosen.skipped) return { skipped: chosen.skipped } as const;
  let r = await runPytestWith(run, chosen.python, files);
  let output = `${r.stdout}\n${r.stderr}`;
  if (chosen.source === "system" && isMissingPytest(r, output)) {
    const fallback = await findManagedPytestFallback(options);
    if (fallback) {
      chosen = fallback;
      r = await runPytestWith(run, chosen.python, files);
      output = `${r.stdout}\n${r.stderr}`;
    }
  }
  return { chosen, r, output } as const;
}

async function checkPytest(options: ProjectCheckOptions, run: Runner) {
  const files = await resolvePaths(options.cwd, options.tests);
  const res = await resolveAndRunPytest(options, run, files);
  if ("skipped" in res) return { name: "pytest", ok: false, skipped: res.skipped };
  if (isMissingPytest(res.r, res.output)) return { name: "pytest", ok: false, skipped: PYTEST_MISSING };
  const parsed = parsePytest(res.output);
  const tailOut = res.r.exitCode !== 0 && !parsed.failures.length ? { tail: tail(res.output) } : {};
  const envField = res.chosen.project ? { pythonEnvironment: res.chosen.project } : {};
  return { name: "pytest", [CHECK_COVERAGE]: { kind: "pytest", files, filtered: Boolean(options.tests?.length), cwd: options.cwd }, ...outcome(res.r), ...envField, summary: parsed.summary, failures: parsed.failures, ...tailOut };
}

async function checkVitest(options: ProjectCheckOptions, run: Runner) {
  const vitest = path.join(options.cwd, "node_modules/vitest/vitest.mjs");
  if (!await fs.stat(vitest).then(s => s.isFile(), () => false)) return { name: "vitest", ok: false, skipped: "vitest is not installed in cwd/node_modules" };
  const files = await resolvePaths(options.cwd, options.tests);
  const { r, report } = await withReportFile("vitest", out => run(process.execPath, [vitest, "run", "--reporter=json", `--outputFile=${out}`, ...files]));
  const parsed = parseVitest(report ?? r.stdout + "\n" + r.stderr);
  return { name: "vitest", [CHECK_COVERAGE]: { kind: "vitest", files, filtered: Boolean(options.tests?.length), cwd: options.cwd }, ...outcome(r), summary: parsed.summary, failures: parsed.failures,
    ...(r.exitCode !== 0 && !parsed.failures.length ? { tail: tail(r.stdout + "\n" + r.stderr) } : {}) };
}

async function checkLint(options: ProjectCheckOptions, run: Runner) {
  const eslint = path.join(options.cwd, "node_modules/eslint/bin/eslint.js");
  if (!await fs.stat(eslint).then(s => s.isFile(), () => false)) return lintScriptFallback(options, run);
  const targets = options.tests?.length ? await resolvePaths(options.cwd, options.tests) : ["."];
  const { r, report } = await withReportFile("eslint", out => run(process.execPath, [eslint, "--format=json", "--output-file", out, ...targets]));
  const output = r.stdout + "\n" + r.stderr;
  const diagnostics = parseEslint(report ?? output);
  return { name: "lint", [CHECK_COVERAGE]: { kind: "lint", files: options.tests?.length ? (targets as string[]) : [], filtered: Boolean(options.tests?.length), cwd: options.cwd }, ...outcome(r), errorCount: diagnostics.length, diagnostics,
    ...(r.exitCode !== 0 && !diagnostics.length ? { tail: tail(output) } : {}) };
}

/**
 * A package without eslint in its own node_modules may lint with its own script (apps/core: check-source.mjs).
 * 2026-12-05: 9 of 16 skipped checks were "eslint is not installed", which failed os_git_worktree_verify too.
 */
async function lintScriptFallback(options: ProjectCheckOptions, run: Runner): Promise<Record<string, unknown>> {
  const skipped = { name: "lint", ok: false, skipped: "eslint is not installed in cwd/node_modules and package.json has no lint script" };
  if (!await hasPackageScript(options.cwd, "lint")) return skipped;
  const npm = npmPath();
  if (!await fs.stat(npm).then(() => true, () => false)) return { ...skipped, skipped: "npm CLI not resolvable from this process" };
  const r = await run(process.execPath, [npm, "run", "--silent", "lint"]);
  const output = r.stdout + "\n" + r.stderr; const diagnostics = parseTsc(output);
  return { name: "lint", via: "npm run lint", [CHECK_COVERAGE]: { kind: "lint", files: [], filtered: false, cwd: options.cwd }, ...outcome(r), ...(diagnostics.length ? { diagnostics } : {}), ...(r.exitCode !== 0 ? { tail: tail(output) } : {}) };
}

/**
 * JSON reports go to a temp file, not stdout: stdout is capped at 64 KB and a report listing every test or file
 * outgrows it on a mid-sized project, which turned a failing run into "0 failures".
 */
async function withReportFile(tool: string, execute: (file: string) => ReturnType<Runner>) {
  const file = path.join(os.tmpdir(), `viper-${tool}-${randomUUID()}.json`);
  try {
    const r = await execute(file);
    const report = await fs.readFile(file, "utf8").catch(() => undefined);
    return { r, report };
  } finally { await fs.rm(file, { force: true }); }
}

async function checkScripts(options: ProjectCheckOptions, run: Runner): Promise<Record<string, unknown>[]> {
  const results: Record<string, unknown>[] = [];
  if (!options.scripts?.length) return [{ name: "script", ok: false, skipped: "provide scripts: [package script names]" }];
  const npm = npmPath();
  if (!await fs.stat(npm).then(() => true, () => false)) return [{ name: "script", ok: false, skipped: "npm CLI not resolvable from this process" }];
  for (const script of options.scripts ?? []) {
    if (!/^[a-zA-Z0-9:_.-]{1,64}$/.test(script)) throw new DetailedToolError("Invalid project_check script", `Invalid script name: ${script}`);
    const r = await run(process.execPath, [npm, "run", "--silent", script]);
    const output = r.stdout + "\n" + r.stderr; const diagnostics = parseTsc(output);
    results.push({ name: "script:" + script, [CHECK_COVERAGE]: { kind: "script", cwd: options.cwd }, ...outcome(r), ...(diagnostics.length ? { diagnostics } : {}), ...(r.exitCode !== 0 ? { tail: tail(output) } : {}) });
  }
  return results;
}
