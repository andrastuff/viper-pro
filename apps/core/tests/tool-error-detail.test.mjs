import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { errorDetail, existingNearby, sameNameBelow } from "../src/tools/os/tool-error.ts";

const enoent = (file) => Object.assign(new Error(`ENOENT: no such file or directory, stat '${file}'`), { code: "ENOENT", syscall: "stat", path: file });

// Generic server layout: the agent's workspace next to unrelated application folders.
function layout() {
  const root = mkdtempSync(path.join(tmpdir(), "srv-"));
  const workspace = path.join(root, "agent", "workspace");
  mkdirSync(workspace, { recursive: true });
  for (const file of ["shop-api/src/routes/orders.ts", "agent/blog/config/app.php"]) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), "x");
  }
  return { root, workspace, done: () => rmSync(root, { recursive: true, force: true }) };
}

test("a relative path missing in the workspace names the sibling application that has it", (t) => {
  const { root, workspace, done } = layout(); t.after(done);
  const scan = [path.dirname(workspace), root];
  assert.deepEqual(existingNearby("src/routes/orders.ts", workspace, scan), [path.join(root, "shop-api/src/routes/orders.ts")]);
  assert.deepEqual(existingNearby("config/app.php", workspace, scan), [path.join(root, "agent/blog/config/app.php")]);
  const detail = errorDetail(enoent(path.join(workspace, "src/routes/orders.ts")), workspace);
  assert.match(detail, /ENOENT stat src\/routes\/orders\.ts/);
  // Real default scan: the workspace parent and grandparent are included, so the sibling app is found.
  assert.ok(detail.includes(`It exists at ${path.join(root, "shop-api/src/routes/orders.ts")}`), detail);
});

test("no suggestion when the path exists nowhere, or for absolute and parent-escaping paths", (t) => {
  const { root, workspace, done } = layout(); t.after(done);
  assert.doesNotMatch(errorDetail(enoent(path.join(workspace, "nope/missing.ts")), workspace), /It exists at/);
  assert.doesNotMatch(errorDetail(enoent("/elsewhere/src/routes/orders.ts"), workspace), /It exists at/);
  assert.deepEqual(existingNearby("../shop-api/src/routes/orders.ts", workspace, [root]), []);
});

test("a guessed folder with the right file name points at the same name deeper in that folder", (t) => {
  const { root, workspace, done } = layout(); t.after(done);
  const deep = path.join(workspace, "proj/app/src/models/standard-models.json");
  mkdirSync(path.dirname(deep), { recursive: true });
  writeFileSync(deep, "x");
  mkdirSync(path.join(workspace, "proj/app/node_modules/pkg"), { recursive: true });
  writeFileSync(path.join(workspace, "proj/app/node_modules/pkg/standard-models.json"), "x");
  const detail = errorDetail(enoent(path.join(workspace, "proj/standard-models.json")), workspace);
  assert.ok(detail.includes("Same name exists at proj/app/src/models/standard-models.json - use it"), detail);
  assert.doesNotMatch(detail, /node_modules/);
  // Same lookup for a missing path that is absolute and outside the workspace root.
  const outside = errorDetail(enoent(path.join(root, "shop-api/orders.ts")), workspace);
  assert.ok(outside.includes(`Same name exists at ${path.join(root, "shop-api/src/routes/orders.ts")}`), outside);
});

test("same-name lookup is bounded: shallowest first, case-insensitive, never the missing path itself, no filesystem root", (t) => {
  const { workspace, done } = layout(); t.after(done);
  for (const file of ["a/Target.txt", "a/b/c/target.txt", "a/b/c/d/target.txt"]) {
    mkdirSync(path.dirname(path.join(workspace, file)), { recursive: true });
    writeFileSync(path.join(workspace, file), "x");
  }
  assert.deepEqual(sameNameBelow(path.join(workspace, "a/target.txt"), "/nowhere"), [path.join(workspace, "a/Target.txt"), path.join(workspace, "a/b/c/target.txt"), path.join(workspace, "a/b/c/d/target.txt")]);
  const hits = sameNameBelow(path.join(workspace, "a/nope/target.txt"), "/nowhere");
  assert.equal(hits[0], path.join(workspace, "a/Target.txt"));
  assert.equal(hits.length, 3);
  assert.deepEqual(sameNameBelow("/definitely-missing-folder/target.txt", "/nowhere"), []);
  // Top-level system folders, users' homes and pseudo filesystems are never walked.
  assert.deepEqual(sameNameBelow("/etc/definitely-missing-folder/passwd", "/nowhere"), []);
  assert.deepEqual(sameNameBelow("/proc/self/definitely-missing/status", "/nowhere"), []);
  assert.deepEqual(sameNameBelow(path.join(workspace, "x/target.txt"), workspace), []);
});

test("a common name (three or more matches) gives no suggestion, two matches list both", (t) => {
  const { workspace, done } = layout(); t.after(done);
  for (const file of ["m/a/index.ts", "m/b/index.ts", "m/c/index.ts"]) {
    mkdirSync(path.dirname(path.join(workspace, file)), { recursive: true });
    writeFileSync(path.join(workspace, file), "x");
  }
  assert.doesNotMatch(errorDetail(enoent(path.join(workspace, "m/index.ts")), workspace), /Same name/);
  rmSync(path.join(workspace, "m/c"), { recursive: true });
  assert.match(errorDetail(enoent(path.join(workspace, "m/index.ts")), workspace), /Same name exists at m\/a\/index\.ts and m\/b\/index\.ts - use it/);
  // A path that exists is not a missing-file error: the hint is only added for ENOENT/ENOTDIR.
  assert.doesNotMatch(errorDetail(Object.assign(new Error("x"), { code: "EACCES", syscall: "open", path: path.join(workspace, "m/index.ts") }), workspace), /Same name/);
});

test("a search cut short by the folder budget suggests nothing", (t) => {
  const { workspace, done } = layout(); t.after(done);
  for (let i = 0; i < 1600; i++) mkdirSync(path.join(workspace, "wide", `d${String(i).padStart(4, "0")}`), { recursive: true });
  mkdirSync(path.join(workspace, "wide/zz"), { recursive: true });
  writeFileSync(path.join(workspace, "wide/zz/needle.txt"), "x");
  assert.deepEqual(sameNameBelow(path.join(workspace, "wide/needle.txt"), "/nowhere"), []);
});
