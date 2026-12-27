import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { canonical, CODE, digest, type EditSnapshot } from "./edit-snapshot.js";
import { sharedTsPool, type ProjectServiceState } from "./language-service.js";
import { findProjectRoot } from "./project-root.js";

const MAX_IMPORTERS = 20;
const TIME_BUDGET_MS = 1500;
type Diagnostic = { file: string; line: number; code: string; message: string };

function declaration(state: ProjectServiceState, file: string): string | undefined {
  const output = state.service.getEmitOutput(file, true, true);
  return output.outputFiles.find(item => /\.d\.[cm]?ts$/i.test(item.name))?.text;
}

function bounded<T>(state: ProjectServiceState, work: () => T): T {
  state.deadline.at = Date.now() + TIME_BUDGET_MS;
  try { return work(); } finally { delete state.deadline.at; }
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
  return emitted === undefined ? undefined : { projectRoot, file, declaration: emitted, beforeSha256: digest(old) };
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
  const { file } = snapshot, state = sharedTsPool.peekProject(snapshot.projectRoot);
  if (!state) return [];
  const started = Date.now(), current = await fs.readFile(file, "utf8");
  if (digest(current) !== expectedSha256 || snapshot.beforeSha256 === expectedSha256) return [];
  const diagnostics = bounded(state, () => {
    const next = declaration(state, file);
    return next === undefined || next === snapshot.declaration ? [] : scanImporters(state, file, started);
  });
  const final = await fs.readFile(file, "utf8");
  return digest(final) === expectedSha256 ? diagnostics : [];
}
