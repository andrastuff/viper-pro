import { z } from "zod";
import { define, location } from "./definition.js";
import { GitWorktrees } from "../../../worktrees/manager.js";
import { mergeWorktree, verifyWorktree } from "../../../worktrees/auto-verify.js";
const id = z.string().regex(/^(?:[a-f0-9]{12}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/); // short IDs + legacy UUIDs
const checks = z.array(z.enum(["typecheck", "test", "script", "pytest", "vitest", "lint"])).min(1).max(6).optional();
const tests = z.array(z.string().min(1).max(1024)).max(200).optional();
export const worktreeTools = [
  define("os_git_worktree_create", "Create a Viper-owned Git worktree and unique branch for experiments without editing the source HEAD/index/files. Default snapshots current tracked and non-ignored untracked work. Uses .viper/worktrees/<12-hex id>, excluded locally from Git. Existing node_modules of the repo root, apps/core and apps/ui are linked (not copied) so checks run immediately; linkDependencies=false skips that. Python venvs are not copied. Returns an explicit cwd. No auto merge.",
    { cwd: location.optional(), label: z.string().max(80).optional(), includeWorkingTree: z.boolean().optional(), linkDependencies: z.boolean().optional() }, false,
    async args => (await GitWorktrees.at(args.cwd ?? ".")).create(args)),
  define("os_git_worktree_list", "Discover managed experimental worktrees and base commits after a restart. Failed/incomplete records require inspection; they are never automatically deleted.",
    { cwd: location.optional() }, true, async args => (await GitWorktrees.at(args.cwd ?? ".")).list()),
  define("os_git_worktree_diff", "Inspect an owned worktree against its original snapshot, including untracked non-ignored files. stat=false returns a bounded patch. Does not merge changes into the main working tree.",
    { cwd: location.optional(), worktreeId: id, stat: z.boolean().optional() }, true,
    async args => (await GitWorktrees.at(args.cwd ?? ".")).diff(args.worktreeId, args.stat)),
  define("os_git_worktree_rollback", "Restore only a Viper-owned experiment to its original snapshot, with a reversible safety checkpoint. Defaults to dryRun=true; removeAdded defaults false. Never resets the source branch or deletes the worktree. Verify ownership and review diff first.",
    { cwd: location.optional(), worktreeId: id, dryRun: z.boolean().optional(), removeAdded: z.boolean().optional() }, false,
    async args => (await GitWorktrees.at(args.cwd ?? ".")).rollback(args.worktreeId, args.dryRun, args.removeAdded)),
  define("os_git_worktree_remove", "Safely remove a Viper-owned experimental worktree: unlinks node_modules junctions first (never touching source node_modules), removes the worktree, deletes its viper/* branch and metadata. Defaults to dryRun=true.",
    { cwd: location.optional(), worktreeId: id, dryRun: z.boolean().optional(), force: z.boolean().optional() }, false,
    async args => (await GitWorktrees.at(args.cwd ?? ".")).remove(args.worktreeId, args.dryRun, args.force)),
  define("os_git_worktree_verify", "Auto-Verifier: runs targeted typecheck, tests/pytest/vitest, lint, and Tree-sitter AST syntax checks inside a Viper-owned worktree plus diff stats, returning a deterministic pass/fail verdict.",
    { cwd: location.optional(), worktreeId: id, checks, tests, cleanupOnFail: z.boolean().optional() }, true,
    (args, signal) => verifyWorktree(args, signal)),
  define("os_git_worktree_merge", "Safely merge verified changes from a Viper-owned worktree into the main working tree: runs Auto-Verifier first, checks patch applicability, creates a pre-merge os_git_checkpoint before applying. Defaults to dryRun=true.",
    { cwd: location.optional(), worktreeId: id, dryRun: z.boolean().optional(), verifyFirst: z.boolean().optional(), cleanupAfter: z.boolean().optional() }, false,
    (args, signal) => mergeWorktree(args, signal)),
];
