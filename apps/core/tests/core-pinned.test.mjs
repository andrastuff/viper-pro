// The pinned tool list decides which tool schemas sit in the cached prompt prefix. A wrong or oversized list fails silently, so check it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { CORE_PINNED_TOOLS } from "../src/config/core-tools.ts";

const ENGINE_PINNED_MAX = 64; // contracts/discovery/config.js PINNED_MAX
const ENGINE_PINNED_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

function sourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (entry.name.endsWith(".ts") && entry.name !== "core-tools.ts") out.push(full);
  }
  return out;
}

test("pinned tools: unique, valid for the engine, within its limit", () => {
  assert.equal(new Set(CORE_PINNED_TOOLS).size, CORE_PINNED_TOOLS.length, "no duplicates");
  assert.ok(CORE_PINNED_TOOLS.length <= ENGINE_PINNED_MAX, `${CORE_PINNED_TOOLS.length} pinned > engine limit ${ENGINE_PINNED_MAX}`);
  for (const name of CORE_PINNED_TOOLS) assert.match(name, ENGINE_PINNED_NAME, name);
});

test("every pinned tool name exists in the source (a typo would pin nothing, silently)", () => {
  const sources = sourceFiles(path.resolve("src")).map(file => fs.readFileSync(file, "utf8"));
  const missing = CORE_PINNED_TOOLS.filter(name => !sources.some(text => text.includes(`"${name}"`)));
  assert.deepEqual(missing, [], `pinned but never defined: ${missing.join(", ")}`);
});

test("tools that real runs use often are pinned, so their first use does not change the tool list (and break the prompt cache)", () => {
  for (const name of ["os_shell_exec", "os_git_diff", "os_git_status", "os_code_outline", "os_project_check", "os_git_checkpoint", "work_claims", "viper_usage"]) {
    assert.ok(CORE_PINNED_TOOLS.includes(name), `${name} should be pinned`);
  }
});
