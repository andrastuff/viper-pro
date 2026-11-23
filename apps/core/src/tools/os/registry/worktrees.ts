import { z } from "zod";
import { define, location } from "./definition.js";
import { GitWorktrees } from "../../../worktrees/manager.js";
const id = z.string().uuid();
export const worktreeTools = [
  define("os_git_worktree_create", "Create a Viper-owned Git worktree and unique branch for experiments without editing the source HEAD/index/files. Default snapshots current tracked and non-ignored untracked work. Uses .viper/worktrees, excluded locally from Git; dependencies/venvs are not copied. Returns an explicit cwd. No auto merge.",
    { cwd: location.optional(), label: z.string().max(80).optional(), includeWorkingTree: z.boolean().optional() }, false,
    async args => (await GitWorktrees.at(args.cwd ?? ".")).create(args)),
  define("os_git_worktree_list", "Discover managed experimental worktrees and base commits after a restart. Failed/incomplete records require inspection; they are never automatically deleted.",
    { cwd: location.optional() }, true, async args => (await GitWorktrees.at(args.cwd ?? ".")).list()),
  define("os_git_worktree_diff", "Inspect an owned worktree against its original snapshot, including untracked non-ignored files. stat=false returns a bounded patch. Does not merge changes into the main working tree.",
    { cwd: location.optional(), worktreeId: id, stat: z.boolean().optional() }, true,
    async args => (await GitWorktrees.at(args.cwd ?? ".")).diff(args.worktreeId, args.stat)),
  define("os_git_worktree_rollback", "Restore only a Viper-owned experiment to its original snapshot, with a reversible safety checkpoint. Defaults to dryRun=true; removeAdded defaults false. Never resets the source branch or deletes the worktree. Verify ownership and review diff first.",
    { cwd: location.optional(), worktreeId: id, dryRun: z.boolean().optional(), removeAdded: z.boolean().optional() }, false,
    async args => (await GitWorktrees.at(args.cwd ?? ".")).rollback(args.worktreeId, args.dryRun, args.removeAdded)),
];
