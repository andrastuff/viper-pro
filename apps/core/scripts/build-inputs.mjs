// What a Core build was made from. The build writes this hash into dist/, so a dist/ that was compiled in another
// checkout (the server has no compiler packages) is recognised as current instead of being rebuilt on restart.
// Lives in apps/core because the Docker image builds without the repository's scripts/ folder. No dependencies.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const CORE_INPUTS = ["src", "package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json", "scripts/build.mjs",
  "scripts/build-inputs.mjs", "vendor/engine.json"];
export const BUILD_RECORD = "build-inputs.json";
const SKIP = new Set(["node_modules", ".next", "dist"]);

/** Adds names and contents below `relative`; change times do not count. */
export function hashSource(hash, root, relative, generated = new Set()) {
  const target = path.join(root, relative);
  if (generated.has(target) || SKIP.has(path.basename(target))) return;
  if (!fs.existsSync(target)) { hash.update(JSON.stringify([relative, null])); return; }
  if (fs.statSync(target).isDirectory()) {
    for (const entry of fs.readdirSync(target).sort()) hashSource(hash, root, path.join(relative, entry), generated);
    return;
  }
  const name = relative.split(path.sep).join("/");
  hash.update(JSON.stringify([name, createHash("sha256").update(fs.readFileSync(target)).digest("hex")]));
}

export function coreInputsHash(coreDir) {
  const hash = createHash("sha256");
  for (const entry of CORE_INPUTS) hashSource(hash, coreDir, entry);
  return hash.digest("hex");
}

/** The hash a dist/ folder says it was built from; undefined for older builds without a record. */
export function recordedInputs(dist) {
  try {
    const { core } = JSON.parse(fs.readFileSync(path.join(dist, BUILD_RECORD), "utf8"));
    return typeof core === "string" ? core : undefined;
  } catch { return undefined; }
}
