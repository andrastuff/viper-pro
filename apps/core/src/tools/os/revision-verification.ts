import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";
import { DirtyFileTracker, sharedDirtyTracker } from "./dirty-files.js";
import { boundedRead } from "./files/read-source.js";
import { workspacePath } from "./workspace.js";

export const CHECK_COVERAGE = Symbol("checkCoverage");
const MAX_SNAPSHOT_FILES = 64;
const MAX_EXTENDS_DEPTH = 16;
const JS_EXT = /\.(?:[cm]?js|jsx)$/i;
const TS_EXT = /\.(?:[cm]?ts|tsx)$/i;
const PY_EXT = /\.py$/i;
const CODE_EXT = /\.(?:[cm]?[jt]sx?|py|go|rs|php|java|rb|cs|c|cpp|h|hpp|kt|swift|dart)$/i;
const canonical = (file: string) => process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file);
const isInside = (dir: string, absFile: string) => {
  const rel = path.relative(path.resolve(dir), absFile);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

export type CheckCoverage =
  | { readonly kind: "typecheck"; readonly files: ReadonlySet<string> | undefined }
  | { readonly kind: "test"; readonly files: readonly string[] }
  | { readonly kind: "vitest"; readonly files: readonly string[]; readonly filtered: boolean; readonly cwd: string }
  | { readonly kind: "pytest"; readonly files: readonly string[]; readonly filtered: boolean; readonly cwd: string }
  | { readonly kind: "lint"; readonly files: readonly string[]; readonly filtered: boolean; readonly cwd: string }
  | { readonly kind: "script"; readonly cwd: string };

async function sha256(file: string): Promise<string | undefined> {
  try {
    const result = await boundedRead(file);
    if (!result.partial) return createHash("sha256").update(result.bytes).digest("hex");
  } catch { /* Unavailable files remain dirty. */ }
  return undefined;
}

function resolveExtendsSpec(fromFile: string, spec: string): string | undefined {
  if (spec.startsWith(".") || path.isAbsolute(spec)) {
    const candidate = path.resolve(path.dirname(fromFile), spec);
    return candidate.endsWith(".json") ? candidate : `${candidate}.json`;
  }
  try { return createRequire(fromFile).resolve(spec); } catch { return undefined; }
}

function extractExtendsSpecs(configObj: unknown): string[] {
  if (typeof configObj !== "object" || configObj === null) return [];
  const ext = (configObj as { extends?: unknown }).extends;
  if (typeof ext === "string") return [ext];
  return Array.isArray(ext) ? ext.filter((v): v is string => typeof v === "string") : [];
}

async function readConfigChain(entry: string): Promise<Map<string, string> | undefined> {
  const configs = new Map<string, string>();
  const queue = [path.resolve(entry)];
  while (queue.length > 0) {
    if (configs.size >= MAX_EXTENDS_DEPTH) return undefined;
    const current = queue.shift()!;
    const key = canonical(current);
    if (configs.has(key)) return undefined;
    const raw = await fs.readFile(current, "utf8").catch(() => undefined);
    if (raw === undefined) return undefined;
    configs.set(key, raw);
    const parsed = ts.parseConfigFileTextToJson(current, raw);
    if (parsed.error) return undefined;
    for (const spec of extractExtendsSpecs(parsed.config)) {
      const target = resolveExtendsSpec(current, spec);
      if (!target) return undefined;
      queue.push(target);
    }
  }
  return configs;
}

/** Captures standalone or extended tsconfig coverage before tsc runs. Unproved configs leave dirty files marked unverified. */
export async function beforeTypecheck(project: string) {
  const configs = await readConfigChain(project);
  if (!configs) return undefined;
  const parsed = ts.readConfigFile(project, p => configs.get(canonical(p)));
  if (parsed.error) return undefined;
  const host: ts.ParseConfigHost = {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    readDirectory: ts.sys.readDirectory,
    fileExists: p => configs.has(canonical(p)) || ts.sys.fileExists(p),
    readFile: p => configs.get(canonical(p)) ?? ts.sys.readFile(p),
  };
  const content = ts.parseJsonConfigFileContent(parsed.config, host, path.dirname(project), undefined, project);
  if (content.errors.length > 0) return undefined;
  return { configs, files: new Set(content.fileNames.map(canonical)) };
}

/** Confirms none of the resolved tsconfig files changed during typecheck before returning covered file paths. */
export async function checkedTypecheckFiles(snapshot: Awaited<ReturnType<typeof beforeTypecheck>>) {
  if (!snapshot) return undefined;
  for (const [key, raw] of snapshot.configs) {
    if (await fs.readFile(key, "utf8").catch(() => undefined) !== raw) return undefined;
  }
  return snapshot.files;
}

export interface VerificationSnapshotEntry { readonly file: string; readonly revision: number; readonly digest: string }

/** Snapshots current dirty revisions and SHA-256 digests prior to running os_project_check. */
export async function snapshotVerification(root: string | undefined, cwd: unknown, tracker: DirtyFileTracker = sharedDirtyTracker) {
  if (!root) return [];
  const directory = await workspacePath(root, typeof cwd === "string" ? cwd : ".").catch(() => undefined);
  if (!directory) return [];
  const snapshot: VerificationSnapshotEntry[] = [];
  for (const entry of tracker.verificationEntries(directory).slice(0, MAX_SNAPSHOT_FILES)) {
    const file = await workspacePath(root, entry.abs).catch(() => undefined);
    if (!file || canonical(file) !== canonical(entry.abs)) continue;
    const digest = await sha256(file);
    if (digest !== undefined) snapshot.push({ file, revision: entry.revision, digest });
  }
  return snapshot;
}

function stemRe(file: string): RegExp | undefined {
  const stem = path.basename(file, path.extname(file)).replace(/^test_|_test$/i, "").replace(/\.(?:test|spec)$/i, "");
  if (stem.length < 2 || stem === "index") return undefined;
  const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[/_.'"\\\\-])${esc}(?:[._'"/\\\\-]|$)`, "i");
}

type LoadedTests = readonly { readonly rel: string; readonly text: string }[];

async function loadTestFiles(cwd: string, files: readonly string[], cache: Map<readonly string[], LoadedTests>): Promise<LoadedTests> {
  const cached = cache.get(files);
  if (cached) return cached;
  const loaded = await Promise.all(files.map(async file => ({
    rel: path.relative(cwd, file).replace(/\\/g, "/"),
    text: await fs.readFile(file, "utf8").catch(() => ""),
  })));
  cache.set(files, loaded);
  return loaded;
}

function pyImportRe(absFile: string): RegExp | undefined {
  const stem = path.basename(absFile, path.extname(absFile));
  if (stem.length < 2) return undefined;
  const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\r?\\n)\\s*(?:import|from)\\s+(?:[A-Za-z0-9_]+\\.)*${esc}\\b`);
}

async function coversPytest(absFile: string, cov: Extract<CheckCoverage, { kind: "pytest" }>, cache: Map<readonly string[], LoadedTests>) {
  if (!PY_EXT.test(absFile) || !isInside(cov.cwd, absFile)) return false;
  if (!cov.filtered || cov.files.some(f => canonical(f) === canonical(absFile))) return true;
  const re = stemRe(absFile);
  const imp = pyImportRe(absFile);
  if (!re && !imp) return false;
  const loaded = await loadTestFiles(cov.cwd, cov.files, cache);
  return loaded.some(t => (re?.test(t.rel) ?? false) || (imp?.test(t.text) ?? false));
}

function coversJsLike(absFile: string, cov: Extract<CheckCoverage, { kind: "vitest" | "lint" }>, tsProject: boolean): boolean {
  if (!isInside(cov.cwd, absFile)) return false;
  if (cov.files.some(f => canonical(f) === canonical(absFile))) return true;
  if (cov.filtered) return false;
  return cov.kind === "vitest" ? (!tsProject && JS_EXT.test(absFile)) : (JS_EXT.test(absFile) || (!tsProject && TS_EXT.test(absFile)));
}

async function checkCoversFile(
  absFile: string,
  cov: CheckCoverage,
  tsProject: boolean,
  testCache: Map<readonly string[], LoadedTests>,
): Promise<boolean> {
  if (cov.kind === "typecheck") return Boolean(cov.files?.has(canonical(absFile)));
  if (cov.kind === "test") return cov.files.some(f => canonical(f) === canonical(absFile));
  if (cov.kind === "pytest") return coversPytest(absFile, cov, testCache);
  if (cov.kind === "script") return CODE_EXT.test(absFile) && isInside(cov.cwd, absFile);
  return coversJsLike(absFile, cov, tsProject);
}

async function isFileCovered(
  absFile: string,
  coverages: readonly CheckCoverage[],
  resultCwd: string,
  tsProject: boolean,
  testCache: Map<readonly string[], LoadedTests>,
): Promise<boolean> {
  if (!isInside(resultCwd, absFile)) return false;
  for (const cov of coverages) {
    if (await checkCoversFile(absFile, cov, tsProject, testCache)) return true;
  }
  return false;
}

function passingCoverages(record: Record<string, unknown>): readonly CheckCoverage[] {
  if (record.ok !== true || !Array.isArray(record.checks)) return [];
  const coverages: CheckCoverage[] = [];
  for (const entry of record.checks) {
    if (typeof entry !== "object" || entry === null) continue;
    const check = entry as Record<PropertyKey, unknown>;
    if (check.ok === true && check[CHECK_COVERAGE]) coverages.push(check[CHECK_COVERAGE] as CheckCoverage);
  }
  return coverages;
}

function asVerificationResult(result: unknown): { readonly cwd: string; readonly coverages: readonly CheckCoverage[] } | undefined {
  if (typeof result !== "object" || result === null) return undefined;
  const record = result as Record<string, unknown>;
  if (typeof record.cwd !== "string") return undefined;
  const coverages = passingCoverages(record);
  return coverages.length ? { cwd: record.cwd, coverages } : undefined;
}

/** Clears dirty status only for snapshot files covered by passing checks whose revision and SHA-256 remain unchanged. */
export async function finishVerification(
  result: unknown,
  snapshot: readonly VerificationSnapshotEntry[],
  tracker: DirtyFileTracker = sharedDirtyTracker,
) {
  if (snapshot.length === 0) return result;
  const verified = asVerificationResult(result);
  if (!verified) return result;
  const tsProject = await fs.stat(path.join(verified.cwd, "tsconfig.json")).then(s => s.isFile(), () => false);
  const testCache = new Map<readonly string[], LoadedTests>();
  for (const item of snapshot) {
    const covered = await isFileCovered(item.file, verified.coverages, verified.cwd, tsProject, testCache);
    if (covered && await sha256(item.file) === item.digest) tracker.clearVerifiedRevision(item.file, item.revision);
  }
  return result;
}
