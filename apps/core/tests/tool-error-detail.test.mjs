import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { errorDetail } from "../src/tools/os/tool-error.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const enoent = (file) => Object.assign(new Error(`ENOENT: no such file or directory, stat '${file}'`), { code: "ENOENT", syscall: "stat", path: file });

test("a repo-relative path missing in the workspace names the absolute path inside Viper's installation", () => {
  const workspace = "/tmp/viper-ws-does-not-exist";
  const detail = errorDetail(enoent(`${workspace}/scripts/start.mjs`), workspace);
  assert.match(detail, /ENOENT stat scripts\/start\.mjs/);
  assert.ok(detail.includes(`It exists at ${path.join(repoRoot, "scripts/start.mjs")}`), detail);
});

test("no suggestion when the path exists nowhere, or for absolute and parent-escaping paths", () => {
  const workspace = "/tmp/viper-ws-does-not-exist";
  assert.doesNotMatch(errorDetail(enoent(`${workspace}/nope/missing.ts`), workspace), /It exists at/);
  assert.doesNotMatch(errorDetail(enoent("/elsewhere/scripts/start.mjs"), workspace), /It exists at/);
  assert.doesNotMatch(errorDetail(enoent(`${workspace}/../src/scripts/start.mjs`), workspace) ?? "", /It exists at/);
});
