import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUILD_RECORD, coreInputsHash } from "./build-inputs.mjs";

const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const dist = path.join(root, "dist");
const staging = mkdtempSync(path.join(root, ".core-build-"));
const output = path.join(staging, "output");
const backup = path.join(staging, "previous");

try {
  const inputs = coreInputsHash(root); // taken before compiling: an edit made meanwhile must not count as built
  const result = spawnSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"),
    "-p", "tsconfig.build.json", "--outDir", output, "--noEmitOnError"], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0 || !existsSync(path.join(output, "main.js"))) throw new Error("Core compilation failed");
  writeFileSync(path.join(output, BUILD_RECORD), `${JSON.stringify({ core: inputs })}\n`);
  if (existsSync(dist)) renameSync(dist, backup);
  try {
    renameSync(output, dist);
  } catch (error) {
    if (existsSync(backup)) renameSync(backup, dist);
    throw error;
  }
} finally {
  if (path.dirname(realpathSync(staging)) !== root || !path.basename(staging).startsWith(".core-build-")) {
    throw new Error("Unexpected Core build staging path");
  }
  // Preserve the previous build if both publication and rollback failed.
  if (existsSync(dist) || !existsSync(backup)) rmSync(staging, { recursive: true, force: true });
}
