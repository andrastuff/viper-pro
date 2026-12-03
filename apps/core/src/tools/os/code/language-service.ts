import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { normalizeOsPath } from "../paths.js";

const MARKERS = ["tsconfig.json", "package.json", "pyproject.toml", "go.mod", "Cargo.toml", "composer.json", "pom.xml", ".git"] as const;
const IGNORED = new Set(["node_modules", ".git", ".next", ".venv", "venv", "dist", "build", ".viper", ".viper-cache", "coverage"]);
const CODE_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;
const MAX_PROJECTS = 4;
const MAX_FALLBACK_FILES = 400;

export type CodeNavMode = "definition" | "references" | "diagnostics";

export interface NavigateOptions {
  readonly path: string; readonly mode: CodeNavMode;
  readonly line?: number | undefined; readonly column?: number | undefined;
  readonly symbol?: string | undefined; readonly boundaryRoot?: string | undefined;
  readonly syncChanges?: boolean | undefined;
}
export interface ProjectServiceState {
  readonly projectRoot: string; readonly compilerOptions: ts.CompilerOptions;
  readonly versions: Map<string, number>; readonly mtimes: Map<string, number>;
  readonly snapshots: Map<string, { readonly version: number; readonly snapshot: ts.IScriptSnapshot }>;
  readonly fileSet: Set<string>; readonly service: ts.LanguageService; touchedAt: number;
  readonly deadline: { at?: number };
}

function canon(file: string): string {
  const resolved = path.resolve(file);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInsideDir(child: string, parent: string): boolean {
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

function readDirEntries(dir: string): fs.Dirent[] {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function collectFallbackFiles(root: string): string[] {
  const found: string[] = [];
  const stack = [root];
  while (stack.length && found.length < MAX_FALLBACK_FILES) {
    const dir = stack.pop()!;
    for (const entry of readDirEntries(dir)) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isFile() && CODE_EXT.test(entry.name)) found.push(full);
      else if (entry.isDirectory() && !IGNORED.has(entry.name)) stack.push(full);
      if (found.length >= MAX_FALLBACK_FILES) break;
    }
  }
  return found;
}

function parseProjectConfig(projectRoot: string) {
  const tsconfigPath = path.join(projectRoot, "tsconfig.json");
  if (fs.existsSync(tsconfigPath)) {
    const read = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
    if (!read.error) {
      const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, projectRoot);
      return { options: parsed.options, fileNames: parsed.fileNames.filter(f => !f.includes("node_modules")) };
    }
  }
  return {
    options: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, allowJs: true },
    fileNames: collectFallbackFiles(projectRoot),
  };
}

function makeServiceHost(
  projectRoot: string,
  compilerOptions: ts.CompilerOptions,
  fileSet: Set<string>,
  versions: Map<string, number>,
  snapshots: Map<string, { readonly version: number; readonly snapshot: ts.IScriptSnapshot }>,
  deadline: { at?: number },
): ts.LanguageServiceHost {
  return {
    getCancellationToken: () => ({ isCancellationRequested: () => deadline.at !== undefined && Date.now() >= deadline.at }),
    getCompilationSettings: () => compilerOptions,
    getScriptFileNames: () => [...fileSet],
    getScriptVersion: fileName => String(versions.get(canon(fileName)) ?? 1),
    getScriptSnapshot: (fileName) => {
      const key = canon(fileName);
      const version = versions.get(key) ?? 1;
      const cached = snapshots.get(key);
      if (cached && cached.version === version) return cached.snapshot;
      const text = ts.sys.readFile(fileName);
      if (text === undefined) return undefined;
      const snapshot = ts.ScriptSnapshot.fromString(text);
      snapshots.set(key, { version, snapshot });
      return snapshot;
    },
    getCurrentDirectory: () => projectRoot,
    getDefaultLibFileName: opts => ts.getDefaultLibFilePath(opts),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  };
}

function resolveOffset(source: ts.SourceFile, line?: number, column?: number, symbol?: string): number {
  if (line !== undefined) {
    return source.getPositionOfLineAndCharacter(Math.max(0, line - 1), Math.max(0, (column ?? 1) - 1));
  }
  if (!symbol) throw new Error("Provide line (and optional column) or symbol name");
  const idx = source.text.indexOf(symbol);
  if (idx < 0) throw new Error(`Symbol '${symbol}' not found in ${path.basename(source.fileName)}`);
  return idx;
}

function formatSpan(program: ts.Program, fileName: string, start: number) {
  const sf = program.getSourceFile(fileName);
  if (!sf) return { line: 1, column: 1, preview: "" };
  const pos = sf.getLineAndCharacterOfPosition(start);
  const lineStart = sf.getPositionOfLineAndCharacter(pos.line, 0);
  const lineEnd = sf.text.indexOf("\n", lineStart);
  const preview = sf.text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim().slice(0, 200);
  return { line: pos.line + 1, column: pos.character + 1, preview };
}

function relPath(root: string, file: string): string {
  return path.relative(root, file).replace(/\\/g, "/");
}

function collectDiagnostics(state: ProjectServiceState, targetFile: string) {
  const { service, projectRoot } = state;
  const raw = [...service.getSyntacticDiagnostics(targetFile), ...service.getSemanticDiagnostics(targetFile)];
  return raw.slice(0, 40).map(diag => {
    const pos = diag.file && diag.start !== undefined ? diag.file.getLineAndCharacterOfPosition(diag.start) : { line: 0, character: 0 };
    return {
      file: relPath(projectRoot, diag.file?.fileName ?? targetFile), line: pos.line + 1, column: pos.character + 1,
      code: `TS${diag.code}`, message: ts.flattenDiagnosticMessageText(diag.messageText, " ").slice(0, 300),
    };
  });
}

function collectProjectDiagnostics(state: ProjectServiceState) {
  const items: ReturnType<typeof collectDiagnostics> = [];
  for (const file of state.fileSet) {
    if (file.endsWith(".d.ts")) continue;
    items.push(...collectDiagnostics(state, file));
    if (items.length >= 40) break;
  }
  return items.slice(0, 40);
}

function readMtimeMs(file: string): number | undefined {
  try { return fs.statSync(file).mtimeMs; } catch { return undefined; }
}

export class PersistentTsPool {
  private readonly projects = new Map<string, ProjectServiceState>();
  peekProject(projectRoot: string): ProjectServiceState | undefined { return this.projects.get(canon(projectRoot)); }
  private evictOldest(): void {
    let oldestKey: string | undefined, oldestTime = Infinity;
    for (const [k, v] of this.projects) if (v.touchedAt < oldestTime) { oldestTime = v.touchedAt; oldestKey = k; }
    if (!oldestKey) return;
    this.projects.get(oldestKey)?.service.dispose();
    this.projects.delete(oldestKey);
  }
  async getProject(projectRoot: string): Promise<ProjectServiceState> {
    const key = canon(projectRoot), existing = this.projects.get(key);
    if (existing) { existing.touchedAt = Date.now(); return existing; }
    if (this.projects.size >= MAX_PROJECTS) this.evictOldest();
    const root = path.resolve(projectRoot), { options, fileNames } = parseProjectConfig(root);
    const versions = new Map<string, number>(), mtimes = new Map<string, number>();
    const snapshots = new Map<string, { readonly version: number; readonly snapshot: ts.IScriptSnapshot }>();
    const fileSet = new Set(fileNames.map(f => path.resolve(f)));
    for (const f of fileSet) { const k = canon(f), m = readMtimeMs(f); versions.set(k, 1); if (m !== undefined) mtimes.set(k, m); }
    const deadline: { at?: number } = {};
    const host = makeServiceHost(root, options, fileSet, versions, snapshots, deadline);
    const state: ProjectServiceState = { projectRoot: root, compilerOptions: options, versions, mtimes, snapshots, fileSet, deadline,
      service: ts.createLanguageService(host, ts.createDocumentRegistry()), touchedAt: Date.now() };
    this.projects.set(key, state);
    return state;
  }

  syncDiskChanges(state: ProjectServiceState): boolean {
    let changed = false;
    for (const file of state.fileSet) {
      const k = canon(file), mtime = readMtimeMs(file);
      if (mtime === undefined || state.mtimes.get(k) === mtime) continue;
      state.mtimes.set(k, mtime);
      state.versions.set(k, (state.versions.get(k) ?? 1) + 1);
      state.snapshots.delete(k);
      changed = true;
    }
    return changed;
  }

  invalidateFile(filePath: string): void {
    const abs = path.resolve(filePath), key = canon(abs), mtime = readMtimeMs(abs);
    for (const proj of this.projects.values()) {
      if (!isInsideDir(abs, proj.projectRoot)) continue;
      proj.versions.set(key, (proj.versions.get(key) ?? 1) + 1);
      if (mtime !== undefined) proj.mtimes.set(key, mtime);
      proj.snapshots.delete(key);
      if (CODE_EXT.test(abs) && fs.existsSync(abs)) proj.fileSet.add(abs);
      proj.touchedAt = Date.now();
    }
  }

  clear(): void {
    for (const proj of this.projects.values()) proj.service.dispose();
    this.projects.clear();
  }
}

export const sharedTsPool = new PersistentTsPool();

function findDefinitions(state: ProjectServiceState, target: string, offset: number) {
  const program = state.service.getProgram();
  const defs = state.service.getDefinitionAtPosition(target, offset) ?? [];
  return defs.filter(d => !d.fileName.includes("node_modules")).slice(0, 20).map(d => ({
    file: relPath(state.projectRoot, d.fileName), kind: d.kind, name: d.name,
    ...(program ? formatSpan(program, d.fileName, d.textSpan.start) : { line: 1, column: 1, preview: "" }),
  }));
}

function findRefs(state: ProjectServiceState, target: string, offset: number) {
  const program = state.service.getProgram();
  const refs: { file: string; line: number; column: number; isDefinition: boolean; preview: string }[] = [];
  for (const group of state.service.findReferences(target, offset) ?? []) {
    for (const ref of group.references) {
      if (ref.fileName.includes("node_modules")) continue;
      refs.push({
        file: relPath(state.projectRoot, ref.fileName), isDefinition: Boolean(ref.isDefinition),
        ...(program ? formatSpan(program, ref.fileName, ref.textSpan.start) : { line: 1, column: 1, preview: "" }),
      });
      if (refs.length >= 40) return refs;
    }
  }
  return refs;
}

function diagnosticsForTarget(state: ProjectServiceState, target: string) {
  if (!fs.statSync(target).isFile()) return collectProjectDiagnostics(state);
  state.fileSet.add(target);
  return state.service.getProgram()?.getSourceFile(target) ? collectDiagnostics(state, target) : [];
}

/** Semantic navigation via persistent in-memory TypeScript LanguageService (definition, references, live diagnostics). */
export async function navigateCode(options: NavigateOptions) {
  const target = normalizeOsPath(options.path);
  const projectRoot = await findProjectRoot(target, options.boundaryRoot);
  const state = await sharedTsPool.getProject(projectRoot);
  if (options.syncChanges !== false) sharedTsPool.syncDiskChanges(state);
  if (options.mode === "diagnostics") {
    const diagnostics = diagnosticsForTarget(state, target);
    return { mode: options.mode, projectRoot, count: diagnostics.length, diagnostics };
  }
  state.fileSet.add(target);
  const sf = state.service.getProgram()?.getSourceFile(target);
  if (!sf) throw new Error(`TypeScript source unavailable for ${relPath(projectRoot, target)}`);
  const offset = resolveOffset(sf, options.line, options.column, options.symbol);
  if (options.mode === "definition") return { mode: options.mode, projectRoot, definitions: findDefinitions(state, target, offset) };
  const references = findRefs(state, target, offset);
  return { mode: options.mode, projectRoot, count: references.length, references };
}
