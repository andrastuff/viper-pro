import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveTargetedChecks } from "../src/tools/os/targeted-check.ts";

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-targeted-"));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  async function write(file, text = "") {
    const full = path.join(root, file);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, text);
  }
  await write("tsconfig.json", "{}");
  return { write, select: async (...files) => (await resolveTargetedChecks(root, files)).tests };
}

test("a direct importer after 120 candidates is still found", async t => {
  const { write, select } = await fixture(t);
  await write("src/widget.ts");
  for (let i = 0; i < 120; i++) await write("tests/other-" + i + ".test.mjs");
  await write("test/late.test.mjs", 'import "../src/widget.js";');
  assert.deepEqual(await select("src/widget.ts"), ["test/late.test.mjs"]);
});

test("edited tests and exact imports precede same-name matches from another package", async t => {
  const { write, select } = await fixture(t);
  for (const pkg of ["a", "b"]) await write("src/" + pkg + "/store.ts");
  for (let i = 0; i < 7; i++) await write("tests/noise-" + i + ".test.mjs", 'import "../src/a/store.js";');
  await write("test/changed.spec.ts");
  await write("test/consumer.test.mjs", 'import { get } from "../src/b/store.js";');
  const tests = await select("src\\b\\store.ts", "test\\changed.spec.ts");
  assert.deepEqual(tests.slice(0, 2), ["test/changed.spec.ts", "test/consumer.test.mjs"]);
  assert.equal(new Set(tests).size, 6);
  assert.equal(tests.length, 6);
});

test("directory and explicit index imports resolve to the correct index.ts", async t => {
  const { write, select } = await fixture(t);
  await write("src/items/index.ts");
  await write("tests/unrelated.test.ts", 'import "../src/users/index";');
  await write("tests/dynamic.test.ts", 'await import("../src/items");');
  await write("tests/common.test.cjs", 'require("../src/items/index.js");');
  assert.deepEqual((await select("src/items/index.ts")).sort(), ["tests/common.test.cjs", "tests/dynamic.test.ts"]);
});

test("deleted sources can still have importers and deleted tests are never scheduled", async t => {
  const { write, select } = await fixture(t);
  await write("tests/still-here.test.ts", 'import "../src/db.js";');
  assert.deepEqual(await select("src/db.ts", "tests/deleted.test.ts"), ["tests/still-here.test.ts"]);
});

test("oversized test files retain name matching without scanning their tail", async t => {
  const { write, select } = await fixture(t);
  await write("tests/ledger.test.mjs", " ".repeat(256 * 1024) + 'import "../src/unseen.js";');
  assert.deepEqual(await select("src/ledger.ts"), ["tests/ledger.test.mjs"]);
  assert.deepEqual(await select("src/unseen.ts"), []);
});
