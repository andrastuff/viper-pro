import type { TrustedScope } from "viper-engine";
import type { WorkspaceResourcesPool } from "../workspace/resources.js";
import { GitWorktrees } from "../worktrees/manager.js";
import { gitCheckpoint, gitCommand, assertGitWorkspace } from "../tools/os/git.js";
import { EvolutionStore } from "./store.js";
import type { EvolutionRecord } from "./store.js";
import type { Evaluate, Evaluation } from "./evaluation.js";
const busy = new Set<string>();
export class EvolutionService {
  constructor(private readonly sourceRoot: string, private readonly pool: WorkspaceResourcesPool, private readonly store: EvolutionStore, private readonly evaluateCandidate: Evaluate, private readonly nativeGitAllowed = true, private readonly harnessDigest?: string) {}
  private authorize(scope: TrustedScope) { if (!this.pool.operator(scope)) throw new Error("Verified operator permission required for evolution"); }
  list(scope: TrustedScope) { this.authorize(scope); return this.store.list(scope); }
  read(scope: TrustedScope, id: string) { this.authorize(scope); return this.store.get(scope, id); }
  propose(scope: TrustedScope, goal: string, acceptance: readonly string[]) { this.authorize(scope); return this.store.create(scope, goal, acceptance); }
  async prepare(scope: TrustedScope, id: string, revision: number) {
    await this.gitAllowed();
    return this.locked(scope, id, revision, async record => {
      if (record.status !== "proposed") throw new Error("Evolution proposal is not awaiting preparation");
      const worktree = await (await GitWorktrees.at(this.sourceRoot)).create({ label: "evolution-" + id });
      const baseTree = (await gitCommand(this.sourceRoot, ["rev-parse", worktree.base + "^{tree}"])).stdout.trim();
      return this.store.save(scope, record, "experimenting", { ...record.body, worktreeId: worktree.id, baseTree });
    });
  }
  async evaluate(scope: TrustedScope, id: string, revision: number, signal?: AbortSignal) {
    await this.gitAllowed();
    return this.locked(scope, id, revision, async record => {
      if (!["experimenting", "evaluated"].includes(record.status)) throw new Error("Evolution proposal is not ready for evaluation");
      const target = await this.target(record), before = await gitCheckpoint({ cwd: target, label: "evolution-candidate" });
      const result = await this.evaluateCandidate(target, signal, { goal: String(record.body.goal), acceptance: record.body.acceptance as readonly string[] });
      const after = await gitCheckpoint({ cwd: target, label: "evolution-after-evaluation" });
      if (before.tree !== after.tree) throw new Error("Candidate changed during evaluation; results are stale");
      return this.store.save(scope, record, result.passed ? "evaluated" : "experimenting", { ...record.body,
        evaluation: result, candidateTree: before.tree, candidateCommit: before.commit });
    });
  }
  async review(scope: TrustedScope, id: string, revision: number, tree: string, decision: "accept" | "reject") {
    await this.gitAllowed();
    return this.locked(scope, id, revision, async record => {
      if (["approved", "rejected"].includes(record.status)) throw new Error("Evolution review is already final");
      if (decision === "reject") return this.store.save(scope, record, "rejected", record.body);
      await this.validateCandidate(record, tree);
      const release = "refs/viper/releases/" + record.id;
      const commit = String(record.body.candidateCommit);
      const previous = await gitCommand(this.sourceRoot, ["rev-parse", "--verify", release], { allowFail: true });
      if (previous.exitCode !== 0) await gitCommand(this.sourceRoot, ["update-ref", release, commit, "0".repeat(commit.length)]);
      else if (previous.stdout.trim() !== commit) throw new Error("Release reference already points to another candidate");
      return this.store.save(scope, record, "approved", { ...record.body, release, deployed: false });
    });
  }
  private async target(record: EvolutionRecord) { return (await (await GitWorktrees.at(this.sourceRoot)).inspect(String(record.body.worktreeId))).target; }
  private async gitAllowed() {
    if (!this.nativeGitAllowed) throw new Error("Docker sandbox requested: native Git evolution is disabled");
    await assertGitWorkspace(this.sourceRoot, this.sourceRoot);
  }
  private async validateCandidate(record: EvolutionRecord, tree: string) {
    const evidence = record.body.evaluation as Evaluation | undefined;
    if (record.status !== "evaluated" || !evidence?.passed || record.body.candidateTree !== tree) throw new Error("Exact successfully evaluated candidate required");
    if (this.harnessDigest !== undefined && evidence.harnessDigest !== this.harnessDigest) throw new Error("Evaluation policy changed; re-evaluate before approval");
    const candidate = await gitCheckpoint({ cwd: await this.target(record), label: "evolution-review" });
    const source = await gitCheckpoint({ cwd: this.sourceRoot, label: "evolution-source-check" });
    if (candidate.tree !== tree || source.tree !== record.body.baseTree) throw new Error("Candidate or source changed; rebase and re-evaluate before approval");
  }
  private async locked<T>(scope: TrustedScope, id: string, revision: number, work: (record: EvolutionRecord) => Promise<T>) {
    this.authorize(scope); if (busy.has(id)) throw new Error("Evolution operation is busy"); busy.add(id);
    try {
      const record = await this.store.get(scope, id); if (record.revision !== revision) throw new Error("Evolution revision conflict");
      return await work(record);
    } finally { busy.delete(id); }
  }
}
