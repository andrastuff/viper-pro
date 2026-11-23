// Build and pack the actual engine package. Never copy a sibling .env or node_modules.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { npm } from "./npm-command.mjs";

const root = process.cwd();
// Engine checkout: argument, VIPER_ENGINE_DIR, or the sibling of the repo (../viper-engine today; from apps/core in the
// monorepo it is ../../../viper-engine).
const engine = path.resolve(process.argv[2] ?? process.env.VIPER_ENGINE_DIR
  ?? ["../viper-engine", "../../../viper-engine"].find(candidate => existsSync(path.join(candidate, "package.json"))) ?? "../viper-engine");
const vendor = path.join(root, "vendor");
if (!existsSync(path.join(engine, "package.json"))) throw new Error("Engine checkout required to prepare a local artifact");
mkdirSync(vendor, { recursive: true });
const stage = mkdtempSync(path.join(vendor, ".pack-"));
try {
  npm(["run", "prepack"], engine, true);
  const [packed] = JSON.parse(npm(["pack", "--ignore-scripts", "--json", "--pack-destination", stage], engine));
  if (packed.name !== "@devduluin/viper-engine") throw new Error("Unexpected engine package identity");
  for (const file of packed.files) {
    if (!/^(dist\/|package\.json$|README\.md$|LICENSE(?:\.md)?$)/.test(file.path)) throw new Error(`Unexpected package file ${file.path}`);
  }
  const bytes = readFileSync(path.join(stage, packed.filename));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const artifact = `viper-engine-${packed.version}-${sha256.slice(0, 16)}.tgz`;
  copyFileSync(path.join(stage, packed.filename), path.join(vendor, artifact));
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  pkg.dependencies["viper-engine"] = `file:vendor/${artifact}`;
  writeFileSync("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(path.join(vendor, "engine.json"), `${JSON.stringify({ name: packed.name, version: packed.version,
    artifact, sha256, integrity: packed.integrity, files: packed.files.length }, null, 2)}\n`);
  npm(["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], root, true);
  // Only the selected release artifact belongs in the host checkout/commit/build context.
  const archive = path.join(root, "artifacts", "engine-archive");
  for (const entry of readdirSync(vendor, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".tgz") || entry.name === artifact) continue;
    mkdirSync(archive, { recursive: true });
    const source = path.resolve(vendor, entry.name);
    if (path.dirname(source) !== path.resolve(vendor)) throw new Error("Unexpected archive source");
    renameSync(source, path.join(archive, `${Date.now()}-${entry.name}`));
  }
  console.log(`Engine artifact prepared and lock updated: ${packed.name}@${packed.version} (${sha256.slice(0, 16)})`);
  console.log("Run npm ci to install this exact artifact before development or compilation.");
} finally {
  const resolvedStage = path.resolve(stage);
  if (path.dirname(resolvedStage) !== path.resolve(vendor) || !path.basename(resolvedStage).startsWith(".pack-")) throw new Error("Unexpected pack staging path");
  rmSync(resolvedStage, { recursive: true, force: true });
}
