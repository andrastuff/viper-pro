import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { executeProgram } from "../tools/os/shell.js";
import { gitCommand } from "../tools/os/git.js";
import { assertValidSyntaxBeforeWrite } from "../tools/os/files/syntax-check.js";
import { parseTap, parseTsc } from "../tools/os/project-check.js";
import { parseVitest } from "../tools/os/project-check-parsers.js";
import { resolveTargetedChecks } from "../tools/os/targeted-check.js";
import type { Evaluate, Evaluation, EvaluationCriteria } from "./evaluation.js";

export const LOCAL_EVALUATOR_POLICY = "local-worktree-v1";
export const LOCAL_EVALUATOR_DIGEST = createHash("sha256").update(LOCAL_EVALUATOR_POLICY).digest("hex");

const RESTRICTED_PATHS = /(?:^|\/)(?:\.env(?:\.|$)|package(?:-lock)?\.json$|apps\/core\/src\/(?:auth|sandbox)\/|apps\/core\/src\/evolution\/(?:evaluation|harness|local-evaluator)\.ts$|apps\/core\/src\/runtime\/(?:authentication|tool-policy)\.ts$|apps\/core\/src\/workspace\/(?:security|access)\.ts$)/i;

interface CheckEntry { readonly name: string; readonly passed: boolean }
interface CandidateChanges { readonly safetyPaths: readonly string[]; readonly activePaths: readonly string[] }

function cleanToken(raw: string): string {
  return raw.trim().replace(/^"|"$/g, "").replace(/\\/g, "/");
}

function parsePorcelain(porcelain: string): CandidateChanges {
  const safety: string[] = [];
  const active: string[] = [];
  for (const line of porcelain.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const raw = line.slice(3);
    const arrow = raw.indexOf(" -> ");
    if (arrow >= 0) {
      const from = cleanToken(raw.slice(0, arrow));
      const to = cleanToken(raw.slice(arrow + 4));
      if (from) safety.push(from);
      if (to) { safety.push(to); active.push(to); }
    } else {
      const p = cleanToken(raw);
      if (p) { safety.push(p); active.push(p); }
    }
  }
  return { safetyPaths: safety, activePaths: active };
}

function linesFrom(stdout: string): string[] {
  return stdout.split(/\r?\n/).map(cleanToken).filter(Boolean);
}

async function baseRevision(target: string, sourceRoot: string): Promise<string | undefined> {
  const sourceHead = await gitCommand(sourceRoot, ["rev-parse", "--verify", "HEAD"], { allowFail: true });
  if (sourceHead.exitCode === 0) return sourceHead.stdout.trim();
  const parent = await gitCommand(target, ["rev-parse", "--verify", "HEAD~1"], { allowFail: true });
  return parent.exitCode === 0 ? parent.stdout.trim() : undefined;
}

async function listCandidateChanges(target: string, sourceRoot: string): Promise<CandidateChanges> {
  const status = await gitCommand(target, ["status", "--porcelain"], { allowFail: true });
  const porcelain = status.exitCode === 0 ? parsePorcelain(status.stdout) : { safetyPaths: [], activePaths: [] };
  const unstaged = await gitCommand(target, ["diff", "--name-only", "HEAD"], { allowFail: true });
  const base = await baseRevision(target, sourceRoot);
  const committed = base
    ? await gitCommand(target, ["diff", "--name-only", base, "HEAD"], { allowFail: true })
    : { exitCode: 1, stdout: "" };
  const extra = [...(unstaged.exitCode === 0 ? linesFrom(unstaged.stdout) : []), ...(committed.exitCode === 0 ? linesFrom(committed.stdout) : [])];
  return {
    safetyPaths: [...new Set([...porcelain.safetyPaths, ...extra])],
    activePaths: [...new Set([...porcelain.activePaths, ...extra])],
  };
}

function checkSafePaths(paths: readonly string[]): CheckEntry {
  const blocked = paths.find(file => RESTRICTED_PATHS.test(file));
  return { name: blocked ? `safety-boundary (blocked: ${blocked})` : "safety-boundary", passed: !blocked };
}

async function isInsideReal(rootReal: string, candidate: string): Promise<boolean> {
  const real = await fs.realpath(candidate).catch(() => undefined);
  if (!real) return false;
  const rel = path.relative(rootReal, real);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function checkSyntaxAll(target: string, paths: readonly string[]): Promise<CheckEntry> {
  const targetReal = await fs.realpath(target).catch(() => path.resolve(target));
  for (const rel of paths) {
    const abs = path.resolve(target, rel);
    if (!await isInsideReal(targetReal, abs)) continue;
    const content = await fs.readFile(abs, "utf8").catch(() => undefined);
    if (content === undefined) continue;
    try { assertValidSyntaxBeforeWrite(abs, content); }
    catch { return { name: `syntax (${rel})`, passed: false }; }
  }
  return { name: "syntax", passed: true };
}

async function pathExists(p: string): Promise<boolean> {
  return fs.lstat(p).then(() => true, () => false);
}

async function findSourceModules(target: string, pkgDir: string, sourceRoot: string): Promise<string | undefined> {
  const relPkg = path.relative(path.resolve(target), path.resolve(pkgDir));
  const candidates = [
    path.join(sourceRoot, relPkg, "node_modules"),
    path.join(sourceRoot, "apps/core/node_modules"),
    path.join(sourceRoot, "node_modules"),
  ];
  for (const candidate of candidates) {
    if (await pathExists(candidate)) return candidate;
  }
  return undefined;
}

/** Temporarily links sourceRoot node_modules into an isolated worktree without mutating its git tree or target files. */
async function withWorktreeModules<T>(target: string, pkgDir: string, sourceRoot: string, work: () => Promise<T>): Promise<T> {
  const linkPath = path.join(pkgDir, "node_modules");
  if (await pathExists(linkPath)) return work();
  const sourceModules = await findSourceModules(target, pkgDir, sourceRoot);
  if (!sourceModules) return work();
  let linked = false;
  try {
    await fs.symlink(sourceModules, linkPath, process.platform === "win32" ? "junction" : "dir");
    linked = true;
  } catch {
    linked = false;
  }
  try { return await work(); }
  finally {
    if (linked) await fs.rmdir(linkPath).catch(() => fs.unlink(linkPath)).catch(() => undefined);
  }
}

async function runWorktreeTypecheck(pkgDir: string, signal?: AbortSignal): Promise<CheckEntry> {
  const tsconfig = path.join(pkgDir, "tsconfig.json");
  const tsc = path.join(pkgDir, "node_modules/typescript/bin/tsc");
  if (!await pathExists(tsconfig)) return { name: "typecheck (skipped: no tsconfig)", passed: true };
  if (!await pathExists(tsc)) return { name: "typecheck (skipped: no tsc)", passed: true };
  const r = await executeProgram(process.execPath, [tsc, "--noEmit", "--pretty", "false", "-p", tsconfig], {
    cwd: pkgDir, timeoutMs: 120_000, maxBufferBytes: 65536, ...(signal ? { signal } : {}),
  });
  const errors = parseTsc(r.stdout + "\n" + r.stderr).length;
  return { name: errors ? `typecheck (${errors} errors)` : "typecheck", passed: r.exitCode === 0 && !r.timedOut && !r.cancelled };
}

async function runVitestSubset(pkgDir: string, vitest: string, tests: readonly string[], signal?: AbortSignal): Promise<CheckEntry> {
  const r = await executeProgram(process.execPath, [vitest, "run", "--reporter=json", ...tests], {
    cwd: pkgDir, timeoutMs: 120_000, maxBufferBytes: 65536, ...(signal ? { signal } : {}),
  });
  const failed = parseVitest(r.stdout + "\n" + r.stderr).failures.length;
  return { name: failed ? `vitest (${failed} failed)` : "vitest", passed: r.exitCode === 0 && !r.timedOut && !r.cancelled };
}

async function runWorktreeTests(pkgDir: string, tests: readonly string[], signal?: AbortSignal): Promise<CheckEntry> {
  if (!tests.length) return { name: "targeted-tests (none matched)", passed: true };
  const vitest = path.join(pkgDir, "node_modules/vitest/vitest.mjs");
  if (await pathExists(vitest)) return runVitestSubset(pkgDir, vitest, tests, signal);
  const nodeTests = tests.filter(t => t.endsWith(".mjs") || t.endsWith(".js"));
  if (!nodeTests.length) return { name: "targeted-tests (skipped: non-node tests)", passed: true };
  const hasTsx = await pathExists(path.join(pkgDir, "node_modules/tsx"));
  const args = [...(hasTsx ? ["--import", "tsx"] : []), "--test", "--test-reporter=tap", ...nodeTests];
  const r = await executeProgram(process.execPath, args, {
    cwd: pkgDir, timeoutMs: 120_000, maxBufferBytes: 65536, ...(signal ? { signal } : {}),
  });
  const failed = parseTap(r.stdout).failures.length;
  return { name: failed ? `targeted-tests (${failed} failed)` : "targeted-tests", passed: r.exitCode === 0 && !r.timedOut && !r.cancelled };
}

/**
 * Local worktree-based evolution evaluator for non-Docker hosts: verifies path safety boundaries, syntax,
 * TypeScript compilation, and related unit tests without mutating the worktree.
 */
export function localWorktreeEvaluator(sourceRoot: string): Evaluate {
  return async (target: string, signal?: AbortSignal, criteria?: EvaluationCriteria): Promise<Evaluation> => {
    const started = Date.now();
    const { safetyPaths, activePaths } = await listCandidateChanges(target, sourceRoot);
    const safety = checkSafePaths(safetyPaths);
    const syntax = await checkSyntaxAll(target, activePaths);
    const plan = await resolveTargetedChecks(target, activePaths);
    const { tscCheck, testCheck } = safety.passed && syntax.passed
      ? await withWorktreeModules(target, plan.cwd, sourceRoot, async () => {
        const tc = await runWorktreeTypecheck(plan.cwd, signal);
        const tt = tc.passed ? await runWorktreeTests(plan.cwd, plan.tests, signal) : { name: "targeted-tests (skipped)", passed: false };
        return { tscCheck: tc, testCheck: tt };
      })
      : { tscCheck: { name: "typecheck (skipped)", passed: false }, testCheck: { name: "targeted-tests (skipped)", passed: false } };
    const checks = [safety, syntax, tscCheck, testCheck];
    const passed = checks.every(c => c.passed);
    const durationMs = Date.now() - started;
    const criteriaDigest = createHash("sha256").update(JSON.stringify(criteria ?? {})).digest("hex");
    return {
      passed,
      harnessDigest: LOCAL_EVALUATOR_DIGEST,
      image: LOCAL_EVALUATOR_POLICY,
      report: { passed, checks, metrics: { changedFiles: activePaths.length, durationMs } },
      durationMs,
      criteriaDigest,
    };
  };
}
