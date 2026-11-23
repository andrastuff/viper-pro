import { gitCommand, gitRoot } from "../tools/os/git.js";
import type { WorkClaims } from "../coordination/claims.js";

/**
 * What changed in the workspace repository that this agent may not know about: recent commits (often by other agents),
 * uncommitted changes, top-level layout and active claims. Read-only, bounded, and never fails viper_status.
 */
export interface RepoAwareness {
  readonly root: string;
  readonly branch: string | null;
  readonly recentCommits: readonly { hash: string; when: string; author: string; subject: string }[];
  readonly uncommitted: { readonly count: number; readonly sample: readonly string[] };
  readonly topLevel: readonly string[];
  readonly activeClaims: readonly { agent: string; area: string; files: readonly string[]; expiresAt: string }[];
  readonly hint: string;
}

const HINT = "Compare with what you assumed earlier in this conversation: files may have been moved or changed by another agent. "
  + "Re-read before editing, and respect active claims (work_claims) of other agents.";

export async function repoAwareness(workspaceRoot: string, claims?: WorkClaims, commitLimit = 8): Promise<RepoAwareness | { error: string }> {
  try {
    const root = await gitRoot(workspaceRoot);
    const run = (args: readonly string[]) => gitCommand(root, args, { allowFail: true }).then(result => result.exitCode === 0 ? result.stdout : "");
    const [branch, log, status, tree, active] = await Promise.all([
      run(["rev-parse", "--abbrev-ref", "HEAD"]),
      run(["log", `-${commitLimit}`, "--date=iso-strict", "--format=%h%x09%ad%x09%an%x09%s"]),
      run(["status", "--porcelain=v1", "--untracked-files=normal"]),
      run(["ls-tree", "--name-only", "HEAD"]),
      claims ? claims.list().catch(() => []) : Promise.resolve([]),
    ]);
    const changed = status.split("\n").filter(Boolean);
    return {
      root, branch: branch.trim() || null,
      recentCommits: log.split("\n").filter(Boolean).map(line => {
        const [hash = "", when = "", author = "", ...subject] = line.split("\t");
        return { hash, when, author, subject: subject.join("\t").slice(0, 160) };
      }),
      uncommitted: { count: changed.length, sample: changed.slice(0, 15).map(line => line.slice(0, 200)) },
      topLevel: tree.split("\n").filter(Boolean).slice(0, 60),
      activeClaims: active.map(claim => ({ agent: claim.agent, area: claim.area, files: claim.files.slice(0, 10), expiresAt: claim.expiresAt })),
      hint: HINT,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message.slice(0, 200) : "repository state unavailable" };
  }
}
