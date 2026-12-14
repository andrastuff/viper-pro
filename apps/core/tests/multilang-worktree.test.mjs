import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { codeOutline } from "../src/tools/os/files/outline.js";
import { buildRepoMap } from "../src/tools/os/code/repo-graph.js";
import { getActiveWorkspaceGraph, touchActiveCodeFile } from "../src/tools/os/code/memory-graph-store.js";
import { GitWorktrees } from "../src/worktrees/manager.js";
import { mergeWorktree, verifyWorktree } from "../src/worktrees/auto-verify.js";
import { allProfiles } from "../src/agents/all-profiles.js";
import { subAgentEngineOptions } from "../src/agents/run-model.js";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";

const agentsMod = await import(new URL("./application/durable/agents.js", import.meta.resolve("viper-engine")).href);
const { createAgentPort } = agentsMod;

test("Tree-sitter parses Python and Go AST outlines + multi-language Repo Graph edges", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "viper-tsitter-"));
  const pyProj = path.join(workspace, "py-svc");
  try {
    await fs.mkdir(path.join(pyProj, "pkg"), { recursive: true });
    await fs.writeFile(path.join(pyProj, "pyproject.toml"), "[project]\nname='py-svc'\n");
    await fs.writeFile(path.join(pyProj, "pkg", "helpers.py"), "class Calculator:\n    def add(self, a, b):\n        return a + b\n");
    await fs.writeFile(path.join(pyProj, "app.py"), "from pkg.helpers import Calculator\n\ndef run():\n    return Calculator().add(1, 2)\n");
    await fs.writeFile(path.join(pyProj, "broken.py"), "def oops(:\n    pass\n");
    await fs.writeFile(path.join(pyProj, "worker.go"), "package main\nfunc ComputeTotal(x int) int {\n\treturn x * 2\n}\n");

    const pyOutline = await codeOutline({ path: path.join(pyProj, "pkg", "helpers.py") });
    assert.equal(pyOutline.syntaxErrors, 0);
    assert.ok(pyOutline.symbols.some(s => s.name === "Calculator" && s.kind === "ClassDeclaration"));
    assert.ok(pyOutline.symbols.some(s => s.name === "add" && s.kind === "MethodDeclaration"));

    const goOutline = await codeOutline({ path: path.join(pyProj, "worker.go") });
    assert.equal(goOutline.syntaxErrors, 0);
    assert.ok(goOutline.symbols.some(s => s.name === "ComputeTotal" && s.exported));

    const map = await buildRepoMap({ path: path.join(pyProj, "app.py"), boundaryRoot: workspace });
    assert.ok(map.graph.nodes.some(n => n.id === "app.py"));
    assert.ok(map.graph.nodes.some(n => n.id === "pkg/helpers.py"));
    assert.ok(map.graph.nodes.some(n => n.id === "worker.go"));
    assert.ok(map.graph.edges.some(e => e.from === "app.py" && e.to === "pkg/helpers.py"));
    assert.equal(map.graph.nodes.find(n => n.id === "broken.py")?.status, "error");

    await touchActiveCodeFile(workspace, path.join(pyProj, "app.py"), true);
    const active = await getActiveWorkspaceGraph(workspace);
    assert.equal(active.graph?.projectName, "py-svc");
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("parallel isolated worktree workers + Auto-Verifier + checkpointed merge", async () => {
  const profiles = allProfiles();
  const worker = profiles.find(p => p.name === "worktree_worker");
  const verifier = profiles.find(p => p.name === "verifier");
  assert.ok(worker?.isolated && worker.writes);
  assert.ok(verifier && !verifier.writes);
  const engineOpts = subAgentEngineOptions();
  assert.equal(engineOpts.subAgents?.profiles().find(p => p.name === "worktree_worker")?.isolated, true);

  // Verify viper-engine allows parallel worktree_worker spawns while still serializing implementer
  const children = [];
  const lease = { workerId: "fixture-worker", fence: 1 };
  const fakeStores = {
    agents: {
      lockParent: async (_scope, runId, token, at) => {
        assert.equal(runId, "run-root");
        assert.deepEqual(token, lease);
        assert.equal(at, 1000);
        return { ok: true };
      },
      findSpawn: async (_s, _r, key) => children.find(c => c.spawnKey === key),
      treeCounts: async () => ({ live: children.length, total: children.length }),
      liveProfiles: async () => children.map(c => c.profile),
      createChild: async (_s, args) => {
        const rec = { runId: args.runId, spawnKey: args.spawnKey, profile: args.profile, status: "running" };
        children.push(rec);
        return rec;
      },
      children: async () => children,
    },
    messages: { append: async () => ({ ok: true }) },
  };
  let seq = 0;
  const port = createAgentPort({
    options: {
      database: { transaction: async fn => fn(fakeStores) },
      profiles: profiles.map(({ name, description, instructions, tools, writes, isolated }) => ({ name, description, instructions, tools, writes, isolated })),
      maxLive: 4,
    },
    scope: scopeFromAuthenticatedIdentity({ appId: parseId("app", "viper"), actorId: parseId("actor", "owner") }),
    run: { runId: "run-root", rootRunId: "run-root", depth: 0 },
    ids: { next: kind => `${kind}-${++seq}` },
    now: () => 1000,
    lease,
  });
  await port.spawn({ key: "wt-1", profile: "worktree_worker", task: "Edit module A" });
  await port.spawn({ key: "wt-2", profile: "worktree_worker", task: "Edit module B" });
  assert.equal(children.length, 2);

  // Now verify real Git worktree verification + blocked failed merge + clean merge + cleanup
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), "viper-wt-verify-"));
  const runGit = args => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  try {
    runGit(["init", "-b", "main"]);
    runGit(["config", "user.email", "test@local"]);
    runGit(["config", "user.name", "Test"]);
    await fs.writeFile(path.join(repo, "mod.py"), "def greet():\n    return 'hi'\n");
    runGit(["add", "mod.py"]);
    runGit(["commit", "-m", "init"]);

    const wtMgr = await GitWorktrees.at(repo);
    const [wtA, wtB] = await Promise.all([
      wtMgr.create({ label: "worker-a", linkDependencies: false }),
      wtMgr.create({ label: "worker-b", linkDependencies: false }),
    ]);

    // Worker A writes broken Python syntax -> Auto-Verifier fails & merge refuses
    await fs.writeFile(path.join(wtA.path, "mod.py"), "def greet(:\n    return 'bad'\n");
    const badVerify = await verifyWorktree({ cwd: repo, worktreeId: wtA.id });
    assert.equal(badVerify.ok, false);
    assert.ok((badVerify.syntaxIssues?.length ?? 0) > 0);
    const blockedMerge = await mergeWorktree({ cwd: repo, worktreeId: wtA.id, dryRun: false });
    assert.equal(blockedMerge.merged, false);
    assert.equal(blockedMerge.blocked, true);

    // Worker B writes clean file -> dryRun passes cleanly without mutating main tree, then real merge succeeds
    await fs.writeFile(path.join(wtB.path, "extra.py"), "def ok():\n    return 42\n");
    const dry = await mergeWorktree({ cwd: repo, worktreeId: wtB.id, dryRun: true });
    assert.equal(dry.canMerge, true);
    assert.equal(await fs.stat(path.join(repo, "extra.py")).catch(() => null), null);

    const applied = await mergeWorktree({ cwd: repo, worktreeId: wtB.id, dryRun: false, cleanupAfter: true });
    assert.equal(applied.merged, true);
    assert.match(await fs.readFile(path.join(repo, "extra.py"), "utf8"), /return 42/);

    // Registration/ownership checks must work on git < 2.36, where `worktree list -z` exits 129.
    // Regression: os_git_worktree_remove failed with "unknown switch z" even in dryRun.
    const wtC = await wtMgr.create({ label: "remove-probe", linkDependencies: false });
    const plan = await wtMgr.remove(wtC.id, true);
    assert.equal(plan.dryRun, true);
    assert.equal(plan.wouldRemoveWorktree, true);
    assert.equal(plan.id, wtC.id);
    const removed = await wtMgr.remove(wtC.id, false);
    assert.equal(removed.removed, true);
    assert.equal(await fs.lstat(wtC.path).then(() => true, () => false), false);
    assert.equal(await wtMgr.list().then(page => page.items.some(i => i.id === wtC.id)), false);
  } finally {
    await fs.rm(repo, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});
