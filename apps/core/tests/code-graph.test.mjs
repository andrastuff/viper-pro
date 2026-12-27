import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import Fastify from "fastify";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { navigateCode, sharedTsPool } from "../src/tools/os/code/language-service.js";
import { findProjectRoot } from "../src/tools/os/code/project-root.js";
import { buildRepoMap } from "../src/tools/os/code/repo-graph.js";
import { getActiveWorkspaceGraph, invalidateWorkspaceGraph, peekActiveRepoMapSummary, touchActiveCodeFile } from "../src/tools/os/code/memory-graph-store.js";
import { checkEditedFileDiagnostics } from "../src/tools/os/code/post-edit-check.js";
import { buildProactiveContext } from "../src/runtime/proactive-context.js";
import { registerCodeGraphRoutes } from "../src/tools/os/code/routes.js";
import { dispatchOsTool } from "../src/tools/os/registry/index.js";

test("persistent LanguageService navigates definitions, references, live diagnostics, and auto-scopes to active project", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "viper-ls-"));
  const subproj = path.join(workspace, "subproj");
  const unrelated = path.join(workspace, "other-repo");
  try {
    await fs.mkdir(path.join(subproj, "src"), { recursive: true });
    await fs.mkdir(path.join(unrelated, "src"), { recursive: true });
    await fs.writeFile(path.join(subproj, "tsconfig.json"), JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true },
      include: ["src/**/*.ts"],
    }));
    await fs.writeFile(path.join(subproj, "src", "math.ts"), "export function multiply(a: number, b: number) {\n  return a * b;\n}\n");
    await fs.writeFile(path.join(subproj, "src", "consumer.ts"), "import { multiply } from './math.js';\nexport const out = multiply(3, 4);\n");
    await fs.writeFile(path.join(unrelated, "src", "extra.ts"), "export const extra = 1;\n");

    const foundRoot = await findProjectRoot(path.join(subproj, "src", "consumer.ts"), workspace);
    assert.equal(path.resolve(foundRoot), path.resolve(subproj));

    const def = await navigateCode({
      path: path.join(subproj, "src", "consumer.ts"),
      mode: "definition",
      symbol: "multiply(3",
      boundaryRoot: workspace,
    });
    assert.equal(def.definitions[0].file, "src/math.ts");
    assert.equal(def.definitions[0].line, 1);

    const refs = await navigateCode({
      path: path.join(subproj, "src", "math.ts"),
      mode: "references",
      symbol: "multiply",
      boundaryRoot: workspace,
    });
    assert.ok(refs.references.some(r => r.file === "src/consumer.ts"));

    // Mutate math.ts to break consumer.ts, invalidate in-memory service, verify live diagnostics update without spawning tsc
    await fs.writeFile(path.join(subproj, "src", "math.ts"), "export function multiply(a: number, b: number, c: number) {\n  return a * b * c;\n}\n");
    sharedTsPool.invalidateFile(path.join(subproj, "src", "math.ts"));
    const diags = await navigateCode({
      path: path.join(subproj, "src", "consumer.ts"),
      mode: "diagnostics",
      boundaryRoot: workspace,
    });
    assert.ok(diags.count > 0);
    assert.equal(diags.diagnostics[0].file, "src/consumer.ts");

    const map = await buildRepoMap({ path: path.join(subproj, "src", "consumer.ts"), boundaryRoot: workspace });
    assert.equal(map.graph.totalFiles, 2); // never leaks unrelated sibling folder!
    assert.ok(map.graph.edges.some(e => e.from === "src/consumer.ts" && e.to === "src/math.ts"));
    assert.match(map.mapText, /REPO MAP/);
    assert.match(map.mapText, /multiply/);

    // Verify dispatchOsTool works for os_repo_map & os_code_navigate
    const dispatched = await dispatchOsTool("os_repo_map", { path: "subproj/src/math.ts" }, { workspaceRoot: workspace });
    assert.equal(dispatched.graph.nodes.length, 2);
  } finally {
    sharedTsPool.clear();
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("memory-graph-store and /api/pro/code-graph stay idle until a code file is touched, then serve active project graph", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "viper-graph-route-"));
  try {
    const empty = await getActiveWorkspaceGraph(workspace);
    assert.equal(empty.graph, null);

    await fs.mkdir(path.join(workspace, "app", "src"), { recursive: true });
    await fs.writeFile(path.join(workspace, "app", "tsconfig.json"), JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true },
      include: ["src/**/*.ts"],
    }));
    await fs.writeFile(path.join(workspace, "app", "src", "index.ts"), "export const hello = 'world';\n");

    await touchActiveCodeFile(workspace, path.join(workspace, "app", "src", "index.ts"));

    const app = Fastify();
    const actor = scopeFromAuthenticatedIdentity({ appId: parseId("app", "viper-pro"), actorId: parseId("actor", "owner") });
    registerCodeGraphRoutes(app, {
      authenticate: async token => (token === "ok-token" ? { appId: actor.appId, actorId: actor.actorId } : undefined),
      resolveRoot: async () => workspace,
    });
    try {
      const unauth = await app.inject({ url: "/api/pro/code-graph" });
      assert.equal(unauth.statusCode, 401);

      const res = await app.inject({ url: "/api/pro/code-graph", headers: { authorization: "Bearer ok-token" } });
      assert.equal(res.statusCode, 200);
      const body = res.json();
      assert.ok(body.graph);
      assert.equal(body.graph.projectName, "app");
      assert.equal(body.graph.nodes[0].path, "src/index.ts");

      // Simulate external edit (e.g. shell/git) changing mtime + invalidating cached UI graph
      await new Promise(r => setTimeout(r, 25));
      await fs.writeFile(path.join(workspace, "app", "src", "index.ts"), "export const hello: number = 'broken';\n");
      invalidateWorkspaceGraph(workspace);
      const refreshed = await app.inject({ url: "/api/pro/code-graph", headers: { authorization: "Bearer ok-token" } });
      assert.equal(refreshed.json().graph.nodes[0].status, "error");

      // Post-edit diagnostics catches broken edit silently when broken, returns undefined when clean
      const brokenDiags = await checkEditedFileDiagnostics(workspace, path.join(workspace, "app", "src", "index.ts"));
      assert.ok(brokenDiags && brokenDiags.length > 0);
      await fs.writeFile(path.join(workspace, "app", "src", "index.ts"), "export const hello: string = 'fixed';\n");
      assert.equal(await checkEditedFileDiagnostics(workspace, path.join(workspace, "app", "src", "index.ts")), undefined);

      // Proactive context stays silent for greetings, injects repo-map summary only for coding prompts
      assert.match(peekActiveRepoMapSummary(workspace) ?? "", /\[repo-map:app\]/);
      assert.equal(await buildProactiveContext({ readCodeMap: () => peekActiveRepoMapSummary(workspace) }, actor, [
        { role: "user", content: [{ type: "text", text: "halo" }] },
      ]), undefined);
      const codeCtx = await buildProactiveContext({ readCodeMap: () => peekActiveRepoMapSummary(workspace) }, actor, [
        { role: "user", content: [{ type: "text", text: "tolong fix bug di module index.ts" }] },
      ]);
      assert.match(codeCtx ?? "", /\[repo-map:app\]/);
    } finally {
      await app.close();
    }
  } finally {
    sharedTsPool.clear();
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("symbol lookup skips comments and prefixes and reports distinct bindings with the same name", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-symbol-offset-"));
  try {
    await fs.writeFile(path.join(root, "tsconfig.json"), JSON.stringify({ include: ["*.ts"] }));
    const address = path.join(root, "module.ts");
    await fs.writeFile(address, [
      "// prepareWidget appears here before its declaration",
      "function prepareWidgets() { return 0; }",
      "export function prepareWidget() { return 1; }",
      "export const result = prepareWidget();",
    ].join("\n"));
    const references = await navigateCode({ path: address, boundaryRoot: root, mode: "references", symbol: "prepareWidget" });
    assert.deepEqual(references.references.map(ref => ref.line).sort((a, b) => a - b), [3, 4]);

    const ambiguous = path.join(root, "shadowed.ts");
    await fs.writeFile(ambiguous, [
      "export function left() {",
      "  const selected = 1; return selected;",
      "}",
      "export function right() {",
      "  const selected = 2; return selected;",
      "}",
    ].join("\n"));
    sharedTsPool.invalidateFile(ambiguous);
    await assert.rejects(navigateCode({ path: ambiguous, boundaryRoot: root, mode: "references", symbol: "selected" }),
      /ambiguous.*line and column.*2:9, 5:9/);
    const exact = await navigateCode({ path: ambiguous, boundaryRoot: root, mode: "references", line: 2, column: 9 });
    assert.deepEqual(exact.references.map(ref => ref.line), [2, 2]);
  } finally {
    sharedTsPool.clear();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Repo Map refreshes same-size graph edits and keeps an explicit focus separate from the workspace view", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-graph-revision-"));
  try {
    await fs.writeFile(path.join(root, "pyproject.toml"), "[project]\nname = 'graph-fixture'\nversion = '1.0.0'\n");
    const file = path.join(root, "alpha.py");
    await fs.writeFile(file, "from beta import value\ndef first_name():\n    return value\n");
    await fs.writeFile(path.join(root, "beta.py"), "value = 1\n");
    await fs.writeFile(path.join(root, "zeta.py"), "value = 2\n");
    await touchActiveCodeFile(root, "beta.py");

    const initial = (await getActiveWorkspaceGraph(root)).graph;
    assert.equal(initial.focusFile, "beta.py");
    assert.deepEqual(initial.nodes.find(node => node.id === "alpha.py").exports, ["first_name"]);
    assert.ok(initial.edges.some(edge => edge.from === "alpha.py" && edge.to === "beta.py"));

    await fs.writeFile(file, "from zeta import value\ndef fixed_name():\n    return value\n");
    const changed = (await getActiveWorkspaceGraph(root)).graph;
    assert.equal(changed.totalFiles, initial.totalFiles);
    assert.equal(changed.edges.length, initial.edges.length);
    assert.deepEqual(changed.nodes.find(node => node.id === "alpha.py").exports, ["fixed_name"]);
    assert.ok(changed.edges.some(edge => edge.from === "alpha.py" && edge.to === "zeta.py"));

    const focused = (await getActiveWorkspaceGraph(root, { focusFile: "alpha.py" })).graph;
    assert.equal(focused.focusFile, "alpha.py");
    assert.equal((await getActiveWorkspaceGraph(root)).graph.focusFile, "beta.py");
  } finally {
    invalidateWorkspaceGraph(root);
    sharedTsPool.clear();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("TypeScript graph refreshes a change that preserves mtime and detects deleted files", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-graph-ts-revision-"));
  try {
    await fs.writeFile(path.join(root, "tsconfig.json"), JSON.stringify({ include: ["*.ts"] }));
    await fs.writeFile(path.join(root, "retained.ts"), "export const retained = 1;\n");
    const file = path.join(root, "change.ts");
    const fixedMtime = new Date("2026-01-01T00:00:00Z");
    await fs.writeFile(file, "export const beforeName = 1;\n");
    await fs.utimes(file, fixedMtime, fixedMtime);
    const before = await buildRepoMap({ path: root, boundaryRoot: root });
    assert.deepEqual(before.graph.nodes.find(node => node.id === "change.ts").exports, ["beforeName"]);

    await fs.writeFile(file, "export const after_Name = 1;\n");
    await fs.utimes(file, fixedMtime, fixedMtime);
    const after = await buildRepoMap({ path: root, boundaryRoot: root });
    assert.deepEqual(after.graph.nodes.find(node => node.id === "change.ts").exports, ["after_Name"]);

    await fs.unlink(file);
    const deleted = await buildRepoMap({ path: root, boundaryRoot: root });
    assert.deepEqual(deleted.graph.nodes.map(node => node.id), ["retained.ts"]);
  } finally {
    sharedTsPool.clear();
    await fs.rm(root, { recursive: true, force: true });
  }
});
