import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { normalizeOsPath } from "../paths.js";
import { sharedDirtyTracker } from "../dirty-files.js";
import { findProjectRoot, sharedTsPool, type ProjectServiceState } from "./language-service.js";
import { collectMultiLangGraph } from "./repo-graph-multilang.js";

export type NodeStatus = "clean" | "dirty" | "error";

export interface CodeGraphNode {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly group: string;
  readonly rank: number;
  readonly exports: readonly string[];
  readonly status: NodeStatus;
  readonly diagnosticCount: number;
  readonly inDegree: number;
  readonly outDegree: number;
}

export interface CodeGraphEdge {
  readonly from: string;
  readonly to: string;
}

export interface CodeGraph {
  readonly projectRoot: string;
  readonly projectName: string;
  readonly generatedAt: number;
  readonly totalFiles: number;
  readonly focusFile?: string | undefined;
  readonly nodes: readonly CodeGraphNode[];
  readonly edges: readonly CodeGraphEdge[];
}

export interface RepoMapOptions {
  readonly path?: string | undefined;
  readonly query?: string | undefined;
  readonly focusFiles?: readonly string[] | undefined;
  readonly maxNodes?: number | undefined;
  readonly boundaryRoot?: string | undefined;
}

const MAX_MAP_NODES = 32;
const CACHE_LIMIT = 4;

interface CachedGraphEntry {
  readonly versionStamp: string;
  readonly allNodes: readonly CodeGraphNode[];
  readonly allEdges: readonly CodeGraphEdge[];
}

const graphCache = new Map<string, CachedGraphEntry>();

function versionStampFor(state: ProjectServiceState): string {
  let sum = 0;
  for (const v of state.versions.values()) sum += v;
  return `${state.fileSet.size}:${sum}`;
}

function relUnix(root: string, abs: string): string {
  return path.relative(root, abs).replace(/\\/g, "/");
}

function isNamedExportDecl(stmt: ts.Statement): stmt is ts.FunctionDeclaration | ts.ClassDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration {
  return ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)
    || ts.isTypeAliasDeclaration(stmt) || ts.isEnumDeclaration(stmt);
}

function statementExportNames(stmt: ts.Statement): string[] {
  const mods = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
  if (!mods?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) return [];
  if (isNamedExportDecl(stmt)) return stmt.name ? [stmt.name.text] : [];
  if (!ts.isVariableStatement(stmt)) return [];
  return stmt.declarationList.declarations
    .map(decl => (ts.isIdentifier(decl.name) ? decl.name.text : ""))
    .filter(Boolean);
}

function exportedSymbols(sf: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const stmt of sf.statements) {
    names.push(...statementExportNames(stmt));
    if (names.length >= 12) return names.slice(0, 12);
  }
  return names;
}

function resolveImportTargets(sf: ts.SourceFile, state: ProjectServiceState, host: ts.CompilerHost): string[] {
  const targets: string[] = [];
  const pre = ts.preProcessFile(sf.text, true, true);
  for (const item of pre.importedFiles) {
    const res = ts.resolveModuleName(item.fileName, sf.fileName, state.compilerOptions, host).resolvedModule;
    if (!res?.resolvedFileName || res.isExternalLibraryImport || res.resolvedFileName.includes("node_modules")) continue;
    const rel = relUnix(state.projectRoot, res.resolvedFileName);
    if (!rel.startsWith("..")) targets.push(rel);
  }
  return [...new Set(targets)];
}

function buildAdjacency(ids: readonly string[], edges: readonly CodeGraphEdge[]) {
  const outMap = new Map<string, string[]>(ids.map(id => [id, []]));
  const inMap = new Map<string, string[]>(ids.map(id => [id, []]));
  for (const e of edges) {
    outMap.get(e.from)?.push(e.to);
    inMap.get(e.to)?.push(e.from);
  }
  return { outMap, inMap };
}

function incomingRankSum(callers: readonly string[], outMap: ReadonlyMap<string, string[]>, scores: ReadonlyMap<string, number>): number {
  let sum = 0;
  for (const caller of callers) sum += (scores.get(caller) ?? 0) / (outMap.get(caller)?.length || 1);
  return sum;
}

function computePageRank(ids: readonly string[], edges: readonly CodeGraphEdge[]): Map<string, number> {
  const n = Math.max(1, ids.length);
  const { outMap, inMap } = buildAdjacency(ids, edges);
  let scores = new Map(ids.map(id => [id, 1 / n]));
  for (let iter = 0; iter < 15; iter++) {
    const next = new Map<string, number>();
    for (const id of ids) {
      next.set(id, 0.15 / n + 0.85 * incomingRankSum(inMap.get(id) ?? [], outMap, scores));
    }
    scores = next;
  }
  return scores;
}

function groupFor(rel: string): string {
  const parts = rel.split("/");
  return parts.length > 2 ? parts.slice(0, 2).join("/") : (parts[0] ?? ".");
}

function collectGraphData(state: ProjectServiceState, sourceFiles: readonly ts.SourceFile[], idSet: ReadonlySet<string>) {
  const host = ts.createCompilerHost(state.compilerOptions);
  const edges: CodeGraphEdge[] = [];
  const exportsByFile = new Map<string, string[]>();
  const diagCounts = new Map<string, number>();

  for (const sf of sourceFiles) {
    const id = relUnix(state.projectRoot, sf.fileName);
    exportsByFile.set(id, exportedSymbols(sf));
    const synDiags = state.service.getSyntacticDiagnostics(sf.fileName).length;
    if (synDiags) diagCounts.set(id, synDiags);
    for (const to of resolveImportTargets(sf, state, host)) {
      if (idSet.has(to) && to !== id) edges.push({ from: id, to });
    }
  }
  return { edges, exportsByFile, diagCounts };
}

const TS_JS_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;

function enrichVisibleSemanticDiags(state: ProjectServiceState, nodes: readonly CodeGraphNode[], dirtySet: ReadonlySet<string>): CodeGraphNode[] {
  const MAX_SEMANTIC_CHECKS = 20;
  const program = state.service.getProgram();
  return nodes.map((node, index) => {
    const abs = path.resolve(state.projectRoot, node.path);
    const hasTsFile = index < MAX_SEMANTIC_CHECKS && TS_JS_EXT.test(node.path) && Boolean(program?.getSourceFile(abs));
    const semantic = hasTsFile ? state.service.getSemanticDiagnostics(abs).length : 0;
    const diagnosticCount = node.diagnosticCount + semantic;
    const status: NodeStatus = diagnosticCount > 0 ? "error" : (dirtySet.has(node.id) ? "dirty" : "clean");
    return { ...node, diagnosticCount, status };
  });
}

function toGraphNode(
  id: string,
  exportsByFile: ReadonlyMap<string, readonly string[]>,
  diagCounts: ReadonlyMap<string, number>,
  ranks: ReadonlyMap<string, number>,
  inDeg: ReadonlyMap<string, number>,
  outDeg: ReadonlyMap<string, number>,
): CodeGraphNode {
  const errCount = diagCounts.get(id) ?? 0;
  return {
    id, label: path.basename(id), path: id, group: groupFor(id),
    rank: Math.round((ranks.get(id) ?? 0) * 1000) / 1000,
    exports: exportsByFile.get(id) ?? [],
    status: errCount > 0 ? "error" : "clean",
    diagnosticCount: errCount,
    inDegree: inDeg.get(id) ?? 0,
    outDegree: outDeg.get(id) ?? 0,
  };
}

function storeGraphCache(root: string, entry: CachedGraphEntry): void {
  if (graphCache.size >= CACHE_LIMIT) {
    const first = graphCache.keys().next().value;
    if (first !== undefined) graphCache.delete(first);
  }
  graphCache.set(root, entry);
}

async function buildGraphSnapshot(state: ProjectServiceState): Promise<CachedGraphEntry> {
  const sourceFiles = (state.service.getProgram()?.getSourceFiles() ?? [])
    .filter(sf => !sf.isDeclarationFile && !sf.fileName.includes("node_modules") && !relUnix(state.projectRoot, sf.fileName).startsWith(".."));
  const tsIds = new Set(sourceFiles.map(sf => relUnix(state.projectRoot, sf.fileName)));
  const multi = await collectMultiLangGraph(state.projectRoot, tsIds);
  const errSum = multi.nodes.reduce((acc, n) => acc + n.syntaxErrors, 0);
  const stamp = `${versionStampFor(state)}|${multi.nodes.length}:${multi.edges.length}:${errSum}`;
  const cached = graphCache.get(state.projectRoot);
  if (cached?.versionStamp === stamp) return cached;

  const tsData = collectGraphData(state, sourceFiles, tsIds);
  const allIds = [...tsIds, ...multi.nodes.map(n => n.id)];
  const edges = [...tsData.edges, ...multi.edges];
  for (const m of multi.nodes) {
    tsData.exportsByFile.set(m.id, [...m.exports]);
    if (m.syntaxErrors) tsData.diagCounts.set(m.id, m.syntaxErrors);
  }
  const ranks = computePageRank(allIds, edges);
  const inDeg = new Map<string, number>(), outDeg = new Map<string, number>();
  for (const e of edges) {
    outDeg.set(e.from, (outDeg.get(e.from) ?? 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }
  const nodes = allIds.map(id => toGraphNode(id, tsData.exportsByFile, tsData.diagCounts, ranks, inDeg, outDeg));
  const entry = { versionStamp: stamp, allNodes: nodes, allEdges: edges };
  storeGraphCache(state.projectRoot, entry);
  return entry;
}

function applyBoost(node: CodeGraphNode, focusSet: ReadonlySet<string>, terms: readonly string[], neighborSet: ReadonlySet<string>): number {
  let score = node.rank;
  if (focusSet.has(node.id)) score += 10;
  if (neighborSet.has(node.id)) score += 2;
  if (node.status === "error") score += 1.5;
  if (node.status === "dirty") score += 1;
  const hay = `${node.id} ${node.exports.join(" ")}`.toLowerCase();
  for (const t of terms) if (t.length >= 2 && hay.includes(t)) score += 1.2;
  return score;
}

function formatMapText(projectName: string, nodes: readonly CodeGraphNode[]): string {
  const lines = [`REPO MAP (${projectName}, top ${nodes.length} modul):`];
  for (const node of nodes) {
    const tag = node.status === "clean" ? "" : ` [${node.status}${node.diagnosticCount ? `:${node.diagnosticCount}` : ""}]`;
    const syms = node.exports.length ? `: ${node.exports.join(", ")}` : "";
    lines.push(`- ${node.path}${tag} (in:${node.inDegree}, out:${node.outDegree})${syms}`);
  }
  return lines.join("\n").slice(0, 4000);
}

function collectNeighborIds(edges: readonly CodeGraphEdge[], focusSet: ReadonlySet<string>): Set<string> {
  const neighbors = new Set<string>();
  for (const e of edges) {
    if (focusSet.has(e.from)) neighbors.add(e.to);
    if (focusSet.has(e.to)) neighbors.add(e.from);
  }
  return neighbors;
}

async function resolveFocusFiles(projectRoot: string, start: string, focusFiles: readonly string[] | undefined): Promise<Set<string>> {
  const focusSet = new Set((focusFiles ?? []).map(f => relUnix(projectRoot, path.resolve(projectRoot, f))));
  const stat = await fs.stat(start).catch(() => undefined);
  if (stat?.isFile()) focusSet.add(relUnix(projectRoot, start));
  return focusSet;
}

/** Builds a PageRank-ordered Repo Graph Map & UI-ready neighborhood graph from the active project in memory. */
export async function buildRepoMap(options: RepoMapOptions = {}) {
  const start = normalizeOsPath(options.path ?? ".");
  const projectRoot = await findProjectRoot(start, options.boundaryRoot);
  const state = await sharedTsPool.getProject(projectRoot);
  sharedTsPool.syncDiskChanges(state);
  const snapshot = await buildGraphSnapshot(state);
  const dirtySet = new Set(sharedDirtyTracker.listDirty(projectRoot));
  const focusSet = await resolveFocusFiles(projectRoot, start, options.focusFiles);
  const neighborSet = collectNeighborIds(snapshot.allEdges, focusSet);
  const terms = (options.query ?? "").toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean);
  const prelim = snapshot.allNodes.map(n => ({
    ...n,
    status: (n.diagnosticCount > 0 ? "error" : dirtySet.has(n.id) ? "dirty" : "clean") as NodeStatus,
  }));
  const limit = Math.min(options.maxNodes ?? MAX_MAP_NODES, 60);
  const picked = [...prelim]
    .sort((a, b) => applyBoost(b, focusSet, terms, neighborSet) - applyBoost(a, focusSet, terms, neighborSet))
    .slice(0, limit);
  const selected = enrichVisibleSemanticDiags(state, picked, dirtySet);
  const selectedIds = new Set(selected.map(n => n.id));
  const edges = snapshot.allEdges.filter(e => selectedIds.has(e.from) && selectedIds.has(e.to));
  const projectName = path.basename(projectRoot);
  const graph: CodeGraph = {
    projectRoot, projectName, generatedAt: Date.now(), totalFiles: snapshot.allNodes.length,
    ...(focusSet.size ? { focusFile: [...focusSet][0] } : {}), nodes: selected, edges,
  };
  return { mapText: formatMapText(projectName, selected), graph };
}
