import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Is the code that is running the code that is in src? Catches two failure modes seen in practice:
 *  - stale: dist was not built from this src (a rebuild + restart is needed to activate it). Decided by content when dist
 *    carries its build record; file times only for older builds, because copying src to a server makes it look newer;
 *  - orphan: dist contains compiled modules with no source file, i.e. it was built from a tree that no longer exists
 *    (2026-11-24: a dist/memory/store.js without workspace scoping ran while src held a different implementation).
 * Read-only, bounded, best effort; never throws.
 */
const CORE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MAX_FILES = 5000;

async function walk(root: string, extension: string, out: Map<string, number>) {
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (out.size >= MAX_FILES) return;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) await walk(full, extension, out);
    else if (entry.name.endsWith(extension) && !entry.name.endsWith(".d.ts")) out.set(full, (await fs.stat(full)).mtimeMs);
  }
}
const relative = (root: string, file: string, extension: string) => path.relative(root, file).slice(0, -extension.length).replace(/\\/g, "/");

function buildWarnings(orphansCount: number, stale: boolean, running: string): string[] {
  const warnings: string[] = [];
  if (orphansCount) {
    warnings.push(`dist has ${orphansCount} module(s) without source: it was built from another tree. Rebuild (npm run build) before trusting runtime behavior.`);
  }
  if (stale && running === "dist") {
    warnings.push("src changed after the running dist was built: changes are not active until a rebuild + restart.");
  }
  return warnings;
}

/** Whether dist was built from the present inputs; undefined when dist has no record or the build scripts are absent. */
async function builtFromCurrentInputs(coreDir: string, dist: string): Promise<boolean | undefined> {
  try {
    const inputs = await import(pathToFileURL(path.join(coreDir, "scripts", "build-inputs.mjs")).href) as {
      coreInputsHash(coreDir: string): string; recordedInputs(dist: string): string | undefined;
    };
    const recorded = inputs.recordedInputs(dist);
    return recorded === undefined ? undefined : recorded === inputs.coreInputsHash(coreDir);
  } catch { return undefined; }
}

export async function buildAwareness(coreDir = CORE_DIR, entry = process.argv[1] ?? "") {
  try {
    const src = path.join(coreDir, "src"), dist = path.join(coreDir, "dist");
    const sources = new Map<string, number>(), compiled = new Map<string, number>();
    await Promise.all([walk(src, ".ts", sources), walk(dist, ".js", compiled)]);
    const running = /[\\/]dist[\\/]/.test(entry) ? "dist" : "src";
    if (!compiled.size) return { running, dist: "absent" as const };
    const sourceNames = new Set([...sources.keys()].map(file => relative(src, file, ".ts")));
    const orphans = [...compiled.keys()].map(file => relative(dist, file, ".js")).filter(name => !sourceNames.has(name)).sort();
    const builtAt = Math.min(...compiled.values()), newestSource = Math.max(0, ...sources.values());
    const current = await builtFromCurrentInputs(coreDir, dist);
    const stale = current === undefined ? newestSource > Math.max(...compiled.values()) : !current;
    const warnings = buildWarnings(orphans.length, stale, running);
    return { running, builtAt: new Date(builtAt).toISOString(), newestSource: new Date(newestSource).toISOString(), stale,
      orphanModules: orphans.slice(0, 20), ...(warnings.length ? { warnings } : {}) };
  } catch { return { running: "unknown", warnings: ["build check unavailable"] }; }
}
