import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import ts from "typescript";
import { findProjectRoot, sharedTsPool, type ProjectServiceState } from "./language-service.js";
import { normalizeOsPath } from "../paths.js";
import { workspacePath } from "../workspace.js";

const CODE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;
const MAX_IMPORTERS = 20;
const TIME_BUDGET_MS = 1500;
const canonical = (file: string) => process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file);
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
type Diagnostic = { file: string; line: number; code: string; message: string };
export interface EditSnapshot { state: ProjectServiceState; file: string; declaration: string; beforeSha256: string }
const editLocks = new Map<string, Promise<void>>();

/** Keep a file's snapshot, write and diagnostics together for concurrent MCP edits. */
export async function withEditSnapshot<T>(
  name: string, args: Record<string, unknown>, root: string | undefined, unrestricted: boolean,
  work: (snapshot?: EditSnapshot) => Promise<T>,
): Promise<T> {
  if (!root || (name !== "os_file_write" && name !== "os_file_edit") || typeof args.path !== "string" || !CODE.test(args.path)) return work();
  const file = unrestricted ? normalizeOsPath(args.path, root) : await workspacePath(root, args.path);
  const key = canonical(file), previous = editLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>(resolve => { release = resolve; });
  editLocks.set(key, next);
  await previous;
  try { return await work(await beforeEdit(root, file, unrestricted).catch(() => undefined)); }
  finally { release(); if (editLocks.get(key) === next) editLocks.delete(key); }
}

function declaration(state: ProjectServiceState, file: string): string | undefined {
  const output = state.service.getEmitOutput(file, true, true);
  return output.outputFiles.find(item => /\.d\.[cm]?ts$/i.test(item.name))?.text;
}

function bounded<T>(state: ProjectServiceState, work: () => T): T {
  state.deadline.at = Date.now() + TIME_BUDGET_MS;
  try { return work(); } finally { delete state.deadline.at; }
}

export async function matchesRevision(file: string, expected: string): Promise<boolean> {
  const current = await fs.readFile(file, "utf8").catch(() => undefined);
  return current !== undefined && digest(current) === expected;
}

/** Read only an existing, already-warm project. */
export async function beforeEdit(workspaceRoot: string, file: string, unrestricted = false): Promise<EditSnapshot | undefined> {
  if (!CODE.test(file)) return undefined;
  const projectRoot = await findProjectRoot(file, unrestricted ? undefined : workspaceRoot);
  const state = sharedTsPool.peekProject(projectRoot);
  if (!state) {
    console.log(JSON.stringify({ event: "viper_post_edit_diagnostics_skipped", reason: "cold_project" }));
    return undefined;
  }
  const old = await fs.readFile(file, "utf8").catch(() => undefined);
  if (old === undefined) return undefined;
  const emitted = bounded(state, () => state.service.getProgram()?.getSourceFile(file)?.text === old ? declaration(state, file) : undefined);
  return emitted === undefined ? undefined : { state, file, declaration: emitted, beforeSha256: digest(old) };
}

function importsFile(state: ProjectServiceState, source: ts.SourceFile, target: string): boolean {
  const imports = ts.preProcessFile(source.text, true, true).importedFiles;
  return imports.some(item => {
    const resolved = ts.resolveModuleName(item.fileName, source.fileName, state.compilerOptions, ts.sys).resolvedModule;
    return resolved !== undefined && canonical(resolved.resolvedFileName) === target;
  });
}

function format(state: ProjectServiceState, diagnostic: ts.Diagnostic): Diagnostic {
  const position = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
  return { file: path.relative(state.projectRoot, diagnostic.file?.fileName ?? "").replace(/\\/g, "/"),
    line: (position?.line ?? 0) + 1, code: `TS${diagnostic.code}`, message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " ").slice(0, 180) };
}

function scanImporters(state: ProjectServiceState, file: string, started: number): Diagnostic[] {
  const program = state.service.getProgram();
  if (!program) return [];
  const target = canonical(file), diagnostics: Diagnostic[] = [];
  const projectFiles = new Set([...state.fileSet].map(canonical));
  let count = 0;
  for (const source of program.getSourceFiles()) {
    if (Date.now() - started >= TIME_BUDGET_MS || count >= MAX_IMPORTERS || diagnostics.length >= 5) break;
    if (!projectFiles.has(canonical(source.fileName)) || canonical(source.fileName) === target || !importsFile(state, source, target)) continue;
    count++;
    diagnostics.push(...state.service.getSemanticDiagnostics(source.fileName).map(item => format(state, item)));
  }
  return diagnostics.slice(0, 5);
}

/** Stop between files at the time budget. TypeScript itself performs each diagnostic synchronously. */
export async function afterEdit(snapshot: EditSnapshot, expectedSha256: string): Promise<readonly Diagnostic[]> {
  const { state, file } = snapshot;
  const started = Date.now(), current = await fs.readFile(file, "utf8");
  if (digest(current) !== expectedSha256 || snapshot.beforeSha256 === expectedSha256) return [];
  const diagnostics = bounded(state, () => {
    const next = declaration(state, file);
    return next === undefined || next === snapshot.declaration ? [] : scanImporters(state, file, started);
  });
  const final = await fs.readFile(file, "utf8");
  return digest(final) === expectedSha256 ? diagnostics : [];
}
