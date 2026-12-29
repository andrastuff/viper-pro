import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BUILD_RECORD, coreInputsHash, recordedInputs } from "../apps/core/scripts/build-inputs.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));

/** A checkout with only what the build check reads. `scripts/lib` resolves its root from its own location. */
async function checkout(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "viper-build-record-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(repo, "scripts"), path.join(root, "scripts"), { recursive: true });
  fs.cpSync(path.join(repo, "apps/core/scripts"), path.join(root, "apps/core/scripts"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
  const core = path.join(root, "apps/core");
  for (const dir of ["src", "dist"]) fs.mkdirSync(path.join(core, dir));
  fs.writeFileSync(path.join(core, "src/main.ts"), "export {};\n");
  fs.writeFileSync(path.join(core, "dist/main.js"), "export {};\n");
  const record = (hash) => fs.writeFileSync(path.join(core, "dist", BUILD_RECORD), JSON.stringify({ core: hash }));
  return { core, record, ...await import(pathToFileURL(path.join(root, "scripts/lib/production.mjs")).href) };
}

test("a dist/ compiled in another checkout of the same source needs no rebuild and does not block a restart", async (t) => {
  const { core, record, staleApps, buildBlocker } = await checkout(t);
  record(coreInputsHash(core));
  assert.deepEqual(staleApps({}, ["core"], { sources: {}, core: "stamp of an older build" }), {});
  assert.deepEqual(staleApps({}, ["core"], null), {});
  assert.equal(buildBlocker({}, ["core"]), undefined);
});

test("changed source is stale, and without compiler packages the restart is blocked up front", async (t) => {
  const { core, record, staleApps, buildBlocker } = await checkout(t);
  record(coreInputsHash(core));
  fs.appendFileSync(path.join(core, "src/main.ts"), "// edited\n");
  assert.match(staleApps({}, ["core"]).core[0], /inputs changed/);
  assert.match(buildBlocker({}, ["core"]), /compiler packages are not installed/);
  fs.mkdirSync(path.join(core, "node_modules/@types/node"), { recursive: true });
  assert.equal(buildBlocker({}, ["core"]), undefined); // the restart can rebuild here
});

test("an older dist/ without a record still relies on the stamp; a damaged record counts as none", async (t) => {
  const { core, staleApps } = await checkout(t);
  assert.deepEqual(staleApps({}, ["core"], { sources: {}, core: coreInputsHash(core) }), {});
  assert.match(staleApps({}, ["core"], { sources: {}, core: "other" }).core[0], /inputs changed/);
  fs.writeFileSync(path.join(core, "dist", BUILD_RECORD), "{");
  assert.equal(recordedInputs(path.join(core, "dist")), undefined);
});
