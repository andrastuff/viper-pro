import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { projectCheck } from "../src/tools/os/project-check.ts";

// 2026-12-05: 9 of 16 skipped checks (and 3 of 6 os_git_worktree_verify failures) were "eslint is not installed" in
// apps/core, whose lint is `node scripts/check-source.mjs`. A lint check must run the package's own lint script then.
test("lint falls back to the package lint script when eslint is not installed", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-lint-"));
  try {
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", private: true, scripts: { lint: "node lint.mjs" } }));
    await fs.writeFile(path.join(dir, "lint.mjs"), "process.exit(0);\n");
    const clean = await projectCheck({ cwd: dir, checks: ["lint"] });
    assert.equal(clean.checks[0].name, "lint");
    assert.equal(clean.checks[0].skipped, undefined);
    assert.equal(clean.checks[0].via, "npm run lint");
    assert.equal(clean.ok, true);

    await fs.writeFile(path.join(dir, "lint.mjs"), "console.error('src/a.ts:3 too complex'); process.exit(1);\n");
    const finding = await projectCheck({ cwd: dir, checks: ["lint"] });
    assert.equal(finding.ok, false);
    assert.equal(finding.checks[0].skipped, undefined);
    assert.match(String(finding.checks[0].tail), /too complex/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("lint without eslint and without a lint script is still reported as skipped", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-lint-"));
  try {
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", private: true, scripts: {} }));
    const res = await projectCheck({ cwd: dir, checks: ["lint"] });
    assert.match(String(res.checks[0].skipped), /eslint/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
