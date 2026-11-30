import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { grepFiles } from "../src/tools/os/files/grep.ts";

test("reaching the match limit exactly with files left unsearched reports truncated (review 2026-11-30)", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "grep-trunc-"));
  try {
    await fs.writeFile(path.join(dir, "a.txt"), "needle\n".repeat(5));
    for (let i = 0; i < 40; i++) await fs.writeFile(path.join(dir, `z${String(i).padStart(2, "0")}.txt`), i === 39 ? "needle\n" : "hay\n");
    const exact = await grepFiles({ path: dir, pattern: "needle", limit: 5 });
    assert.equal(exact.matches.length, 5);
    assert.equal(exact.truncated, true, "other files were never searched");
    const all = await grepFiles({ path: dir, pattern: "needle", limit: 50 });
    assert.equal(all.matches.length, 6);
    assert.equal(all.truncated, false, "everything searched, nothing cut");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
