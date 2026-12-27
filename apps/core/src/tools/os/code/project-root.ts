import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const MARKERS = ["tsconfig.json", "package.json", "pyproject.toml", "go.mod", "Cargo.toml", "composer.json", "pom.xml", ".git"] as const;

export function canon(file: string): string {
  const resolved = path.resolve(file);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function isInsideDir(child: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

async function initialDir(resolved: string): Promise<string> {
  const stat = await fsp.stat(resolved).catch(() => undefined);
  return stat?.isFile() ? path.dirname(resolved) : resolved;
}

function hasSecondaryMarker(dir: string): boolean {
  return MARKERS.slice(1).some(marker => fs.existsSync(path.join(dir, marker)));
}

function hasReachedStop(dir: string, bound: string | undefined): boolean {
  const parent = path.dirname(dir);
  return parent === dir || (bound !== undefined && canon(dir) === canon(bound));
}

/** Walks upward from startPath to find the closest project marker without escaping boundaryRoot. */
export async function findProjectRoot(startPath: string, boundaryRoot?: string): Promise<string> {
  const startDir = await initialDir(path.resolve(startPath));
  const bound = boundaryRoot ? path.resolve(boundaryRoot) : undefined;
  let dir = startDir;
  let fallback: string | undefined;

  while (!bound || isInsideDir(dir, bound)) {
    if (fs.existsSync(path.join(dir, "tsconfig.json"))) return dir;
    if (!fallback && hasSecondaryMarker(dir)) fallback = dir;
    if (hasReachedStop(dir, bound)) break;
    dir = path.dirname(dir);
  }
  return fallback ?? startDir;
}
