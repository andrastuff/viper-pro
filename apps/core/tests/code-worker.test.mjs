import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { afterEdit, beforeEdit, buildRepoMap, codeWorkerPid, diagnoseEdited, navigateCode, stopCodeWorker } from "../src/tools/os/code/code-client.ts";
import { sharedDirtyTracker } from "../src/tools/os/dirty-files.ts";

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function gone(pid) {
  for (let i = 0; i < 100 && alive(pid); i++) await new Promise(resolve => setTimeout(resolve, 50));
  return !alive(pid);
}
async function project(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-code-worker-"));
  t.after(async () => { stopCodeWorker(); await fs.rm(root, { recursive: true, force: true }); });
  await fs.writeFile(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext",
    moduleResolution: "NodeNext", strict: true, noEmit: true, types: [] }, include: ["*.ts"] }));
  await fs.writeFile(path.join(root, "a.ts"), "export const a: number = 1;\n");
  await fs.writeFile(path.join(root, "b.ts"), "import { a } from \"./a.js\";\nexport const b: number = a;\n");
  return root;
}

test("analysis runs in one other process and sees edits, new files and importers", async t => {
  const root = await project(t), file = path.join(root, "a.ts");
  assert.equal(await beforeEdit(root, file), undefined);
  assert.equal(codeWorkerPid(), undefined, "looking at the old file starts nothing");

  const found = await navigateCode({ path: file, mode: "references", symbol: "a", boundaryRoot: root });
  assert.ok(found.references.some(item => item.file === "b.ts"));
  const pid = codeWorkerPid();
  assert.ok(pid && pid !== process.pid);

  const snapshot = await beforeEdit(root, file), next = "export const a: string = \"x\";\n";
  await fs.writeFile(file, next);
  assert.deepEqual(await diagnoseEdited(file, root), []);
  const { digest } = await import("../src/tools/os/code/edit-snapshot.ts");
  assert.equal((await afterEdit(snapshot, digest(next)))[0]?.file, "b.ts");

  await fs.writeFile(path.join(root, "c.ts"), "export const c: number = \"wrong\";\n");
  assert.equal((await diagnoseEdited(path.join(root, "c.ts"), root))[0]?.code, "TS2322");
  assert.equal(codeWorkerPid(), pid);
});

test("the repo map knows the files this process has marked as edited", async t => {
  const root = await project(t);
  sharedDirtyTracker.recordModified(root, "a.ts");
  const map = await buildRepoMap({ path: root, boundaryRoot: root });
  assert.equal(map.graph.nodes.find(node => node.path === "a.ts")?.status, "dirty");
});

test("an error comes back as an error, and a killed process is replaced", async t => {
  const root = await project(t), file = path.join(root, "a.ts");
  await assert.rejects(navigateCode({ path: path.join(root, "missing.ts"), mode: "definition", symbol: "a", boundaryRoot: root }));
  const pid = codeWorkerPid(), pending = navigateCode({ path: file, mode: "diagnostics", boundaryRoot: root });
  process.kill(pid, "SIGKILL");
  await assert.rejects(pending, /stopped/);
  assert.equal((await navigateCode({ path: file, mode: "diagnostics", boundaryRoot: root })).count, 0);
  assert.notEqual(codeWorkerPid(), pid);
  const last = codeWorkerPid();
  stopCodeWorker();
  assert.ok(await gone(last));
});
