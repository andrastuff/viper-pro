import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { GitWorktrees } from "./manager.js";
import { gitCheckpoint, gitCommand, gitDiff, gitRoot, snapshotTree } from "../tools/os/git.js";
import { resolveTargetedChecks, targetedProjectCheck } from "../tools/os/targeted-check.js";
import type { CheckKind } from "../tools/os/project-check.js";
import { parseTreeSitterFile, supportsTreeSitter } from "../tools/os/code/tree-sitter.js";
import { invalidateWorkspaceGraph } from "../tools/os/code/memory-graph-store.js";
import { sharedDirtyTracker } from "../tools/os/dirty-files.js";

export interface VerifyWorktreeOptions {
  readonly cwd?: string | undefined;
  readonly worktreeId: string;
  readonly checks?: readonly CheckKind[] | undefined;
  readonly tests?: readonly string[] | undefined;
  readonly cleanupOnFail?: boolean | undefined;
}

export interface MergeWorktreeOptions {
  readonly cwd?: string | undefined;
  readonly worktreeId: string;
  readonly dryRun?: boolean | undefined;
  readonly verifyFirst?: boolean | undefined;
  readonly cleanupAfter?: boolean | undefined;
}

async function checkMultiLangSyntax(worktreePath: string, files: readonly string[]) {
  const issues: { file: string; line: number; code: string; message: string }[] = [];
  for (const rel of files) {
    if (!supportsTreeSitter(rel)) continue;
    const text = await fs.readFile(path.join(worktreePath, rel), "utf8").catch(() => undefined);
    if (text === undefined) continue;
    const parsed = await parseTreeSitterFile(rel, text).catch(() => undefined);
    if (parsed?.syntaxErrors) {
      issues.push({ file: rel, line: 1, code: "AST_SYNTAX", message: "Syntax error detected by Tree-sitter AST" });
    }
    if (issues.length >= 10) break;
  }
  return issues;
}

async function hasNodeCheckTarget(worktreePath: string, files: readonly string[]) {
  const hasManifest = await fs.stat(path.join(worktreePath, "tsconfig.json")).then(() => true, () => false)
    || await fs.stat(path.join(worktreePath, "package.json")).then(() => true, () => false);
  return hasManifest && files.some(f => /\.(?:[cm]?[tj]sx?|json)$/i.test(f));
}

/**
 * Explicit checks must still run in the changed package (apps/core, apps/ui): the worktree root has no
 * tsconfig/typescript/eslint, so running there always reported "not installed in cwd/node_modules".
 */
async function checkCwd(options: VerifyWorktreeOptions, target: string, filesChanged: readonly string[]): Promise<string> {
  const explicit = Boolean(options.checks?.length || options.tests?.length);
  return explicit && filesChanged.length > 0 ? (await resolveTargetedChecks(target, filesChanged)).cwd : target;
}

async function runWorktreeChecks(options: VerifyWorktreeOptions, target: string, filesChanged: readonly string[], signal?: AbortSignal) {
  const needsNodeCheck = options.checks?.length || options.tests?.length || await hasNodeCheckTarget(target, filesChanged);
  if (!needsNodeCheck) return { ok: true, skipped: true, reason: "AST-verified (no TS/Node manifest changes)" } as Record<string, unknown>;
  const cwd = await checkCwd(options, target, filesChanged);
  return await targetedProjectCheck({ cwd, checks: options.checks, tests: options.tests, signal }, filesChanged) as Record<string, unknown>;
}

/** Runs isolated Auto-Verifier (targeted typecheck/tests/lint + Tree-sitter AST syntax) inside a Viper worktree. */
export async function verifyWorktree(options: VerifyWorktreeOptions, signal?: AbortSignal) {
  const mgr = await GitWorktrees.at(options.cwd ?? ".");
  const { record, target } = await mgr.inspect(options.worktreeId);
  const diff = await gitDiff({ cwd: target, base: record.base, stat: true, raw: true });
  const filesChanged = diff.files.map(f => String(f.path ?? "")).filter(Boolean);

  const checks = await runWorktreeChecks(options, target, filesChanged, signal);
  const syntaxIssues = await checkMultiLangSyntax(target, filesChanged);
  const ok = checks.ok !== false && syntaxIssues.length === 0;
  if (!ok && options.cleanupOnFail) await mgr.remove(options.worktreeId, false, true).catch(() => undefined);

  return {
    ok,
    worktreeId: options.worktreeId,
    branch: record.branch,
    path: target,
    filesChanged,
    fileCount: diff.fileCount,
    diffStat: diff.diff,
    checks,
    ...(syntaxIssues.length ? { syntaxIssues } : {}),
  };
}

async function writeWorktreePatch(target: string, base: string, patchFile: string): Promise<boolean> {
  const tree = await snapshotTree(target, true);
  await gitCommand(target, ["diff", `--output=${patchFile}`, "--no-color", "--no-renames", "--binary", base, tree], { raw: true });
  const stat = await fs.stat(patchFile).catch(() => undefined);
  return Boolean(stat && stat.size > 0);
}

async function applyWorktreePatch(
  sourceRoot: string,
  mgr: GitWorktrees,
  options: MergeWorktreeOptions,
  patchFile: string,
  verification: Awaited<ReturnType<typeof verifyWorktree>> | undefined,
) {
  const dryRun = options.dryRun !== false;
  const checkApply = await gitCommand(sourceRoot, ["apply", "--check", patchFile], { allowFail: true, raw: true });
  if (checkApply.exitCode !== 0) {
    return { merged: false, conflict: true, dryRun, worktreeId: options.worktreeId, reason: checkApply.stderr.trim().slice(0, 600), ...(verification ? { verification } : {}) };
  }
  if (dryRun) {
    return { merged: false, dryRun: true, canMerge: true, worktreeId: options.worktreeId, ...(verification ? { verification } : {}) };
  }
  const checkpoint = await gitCheckpoint({ cwd: sourceRoot, label: `pre-merge-${options.worktreeId}` });
  await gitCommand(sourceRoot, ["apply", patchFile], { raw: true });
  sharedDirtyTracker.clearDirty(sourceRoot);
  invalidateWorkspaceGraph(sourceRoot);
  if (options.cleanupAfter) await mgr.remove(options.worktreeId, false, true).catch(() => undefined);
  return { merged: true, dryRun: false, worktreeId: options.worktreeId, checkpoint: checkpoint.name, cleanedUp: Boolean(options.cleanupAfter), ...(verification ? { verification } : {}) };
}

/** Verifies and safely merges a Viper-owned worktree back into the source tree (dryRun=true by default). */
export async function mergeWorktree(options: MergeWorktreeOptions, signal?: AbortSignal) {
  const sourceRoot = await gitRoot(options.cwd ?? ".");
  const mgr = await GitWorktrees.at(sourceRoot);
  const { record, target } = await mgr.inspect(options.worktreeId);

  const verification = options.verifyFirst === false ? undefined : await verifyWorktree({ cwd: sourceRoot, worktreeId: options.worktreeId }, signal);
  if (verification && !verification.ok) {
    return { merged: false, blocked: true, worktreeId: options.worktreeId, reason: "Auto-verifier failed; fix worktree before merge.", verification };
  }

  const patchFile = path.join(os.tmpdir(), `viper-wt-${randomUUID()}.patch`);
  try {
    const hasDiff = await writeWorktreePatch(target, record.base, patchFile);
    if (!hasDiff) {
      return { merged: false, empty: true, worktreeId: options.worktreeId, dryRun: options.dryRun !== false, ...(verification ? { verification } : {}), note: "Worktree has no diff to merge." };
    }
    return await applyWorktreePatch(sourceRoot, mgr, options, patchFile, verification);
  } finally {
    await fs.rm(patchFile, { force: true }).catch(() => undefined);
  }
}
