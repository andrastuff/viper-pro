import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { errorDetail, existingNearby } from "../src/tools/os/tool-error.ts";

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
