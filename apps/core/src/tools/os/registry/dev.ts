import { z } from "zod";
import { define, location } from "./definition.js";
import { targetedProjectCheck } from "../targeted-check.js";
import { sharedDirtyTracker } from "../dirty-files.js";
import { gitCheckpoint, gitDiff, gitRollback, gitStatus, gitVerifyRevision } from "../git.js";
import { TOOL_TIMEOUT_MAX_MS } from "../../../config/limits.js";

const relativePaths = z.array(z.string().min(1).max(1024)).max(200).optional();
/** Self-healing loop: os_git_checkpoint -> os_file_edit -> os_project_check -> fix, or os_git_rollback. */
export const devTools = [
  define("os_project_check", "Verify code after edits: runs TypeScript typecheck, node:test, pytest (Python via project .venv, optional pythonProject, or Viper's managed python_execute env), vitest, eslint lint and/or package.json scripts in cwd, returning parsed diagnostics (file, line, column, code, message) and failing tests instead of raw logs. When checks/tests are omitted, auto-targets modified dirty files across packages/callers (including Python). Executes project code natively.",
    { cwd: location.optional(), checks: z.array(z.enum(["typecheck", "test", "script", "pytest", "vitest", "lint"])).min(1).max(6).optional(),
      tests: relativePaths, scripts: z.array(z.string().min(1).max(64)).max(10).optional(), tsconfig: z.string().min(1).max(1024).optional(),
      pythonProject: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/).optional(),
      timeoutMs: z.number().int().min(1000).max(TOOL_TIMEOUT_MAX_MS).optional() }, false,
    (args, signal) => {
      const cwd = args.cwd ?? ".";
      return targetedProjectCheck({ ...args, cwd, signal }, sharedDirtyTracker.listDirty(cwd));
    }),
  define("os_git_status", "Read-only git status of the repository containing cwd: branch, counts per status (modified/untracked/...), the first 30 changed paths and recent Viper checkpoints. summary=false lists up to 200 paths.",
    { cwd: location.optional(), summary: z.boolean().optional() }, true, args => gitStatus({ cwd: args.cwd ?? ".", summary: args.summary })),
  define("os_git_verify_revision", "Check if a Git ref or revision resolves to a commit. Returns found=false for a missing revision. Use instead of shell probes for HEAD, branches, tags and commit IDs.",
    { cwd: location.optional(), revision: z.string().min(1).max(256) }, true,
    (args, signal) => gitVerifyRevision(args.cwd ?? ".", args.revision, signal)),
  define("os_git_diff", "Read-only diff of the CURRENT working tree (including untracked, non-ignored files) against a checkpoint name or git revision (default HEAD). stat=true (default) gives a compact summary; stat=false gives the patch.",
    { cwd: location.optional(), base: z.string().min(1).max(128).optional(), paths: relativePaths, stat: z.boolean().optional(),
      maxBytes: z.number().int().min(1024).max(65536).optional() }, true, args => gitDiff({ ...args, cwd: args.cwd ?? "." })),
  define("os_git_checkpoint", "Create a restorable snapshot before risky edits. Stored as refs/viper/checkpoints/<name>; does NOT commit to the branch or touch HEAD, index or files. Ignored files (.env) are excluded.",
    { cwd: location.optional(), label: z.string().max(80).optional() }, false, args => gitCheckpoint({ ...args, cwd: args.cwd ?? "." })),
  define("os_git_rollback", "Restore files to a checkpoint (or revision). Use dryRun first. Automatically saves a pre-rollback checkpoint so the rollback can be undone. Files added after the checkpoint are kept unless removeAdded=true.",
    { cwd: location.optional(), checkpoint: z.string().min(1).max(128), paths: relativePaths, dryRun: z.boolean().optional(), removeAdded: z.boolean().optional() },
    false, args => gitRollback({ ...args, cwd: args.cwd ?? "." })),
];
