import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { projectCheck } from "../src/tools/os/project-check.ts";

const withPackage = async (scripts, body) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-test-script-"));
  try {
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", private: true, scripts }));
    await body(dir);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
};

// 2026-12-23 bench: checks ["test"] without files was skipped, reported as a failed command, and ended correct runs partial.
test("test without files runs the package test script and reports its real result", () => withPackage({ test: "node t.mjs" }, async dir => {
  await fs.writeFile(path.join(dir, "t.mjs"), "console.log('2 passed');\n");
  const pass = await projectCheck({ cwd: dir, checks: ["test"] });
  assert.equal(pass.ok, true);
  assert.equal(pass.checks[0].via, "npm run test");
  assert.match(String(pass.checks[0].tail), /2 passed/);

  await fs.writeFile(path.join(dir, "t.mjs"), "console.error('expected 3 got 4'); process.exit(1);\n");
  const fail = await projectCheck({ cwd: dir, checks: ["test"] });
  assert.equal(fail.ok, false);
  assert.equal(fail.checks[0].skipped, undefined);
  assert.match(String(fail.checks[0].tail), /expected 3 got 4/);
}));

test("test without files and without a test script is still skipped", () => withPackage({}, async dir => {
  const res = await projectCheck({ cwd: dir, checks: ["test"] });
  assert.equal(res.ok, false);
  assert.match(String(res.checks[0].skipped), /provide tests/);
}));
