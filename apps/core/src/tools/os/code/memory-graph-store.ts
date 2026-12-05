import path from "node:path";
import { findProjectRoot, sharedTsPool } from "./language-service.js";
import { buildRepoMap, type CodeGraph } from "./repo-graph.js";
import { isSupportedCodeFile } from "./tree-sitter.js";

const MAX_RECENT_TOUCHED = 12;

interface WorkspaceMemoryEntry {
  activeProjectRoot: string;
  readonly touchedFiles: string[];
  cachedGraph?: CodeGraph;
}

function normRoot(root: string): string {
  const resolved = path.resolve(root);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

const activeByWorkspace = new Map<string, WorkspaceMemoryEntry>();

function nextTouchedList(prev: WorkspaceMemoryEntry | undefined, projectRoot: string, rel: string, isCodeFile: boolean): string[] {
  const prevFiles = prev?.activeProjectRoot === projectRoot ? prev.touchedFiles : [];
  return isCodeFile ? [rel, ...prevFiles.filter(f => f !== rel)].slice(0, MAX_RECENT_TOUCHED) : prevFiles;
}

function resolveAbsTarget(workspaceRoot: string, filePath: string, invalidate: boolean): string {
  const abs = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(workspaceRoot, filePath);
  if (invalidate) sharedTsPool.invalidateFile(abs);
  return abs;
}

/** Records that an active code file (or mapped project directory) was touched without eager full-repo indexing. */
export async function touchActiveCodeFile(
  workspaceRoot: string | undefined,
  filePath: string,
  mutated = false,
  allowDir = false,
): Promise<void> {
  if (!workspaceRoot) return;
  const isCodeFile = isSupportedCodeFile(filePath);
  if (!isCodeFile && !allowDir) return;
  const abs = resolveAbsTarget(workspaceRoot, filePath, mutated && isCodeFile);
  const projectRoot = await findProjectRoot(abs, workspaceRoot);
  if (!isCodeFile && normRoot(projectRoot) === normRoot(workspaceRoot)) return;
  const key = normRoot(workspaceRoot);
  const rel = path.relative(projectRoot, abs).replace(/\\/g, "/");
  activeByWorkspace.set(key, {
    activeProjectRoot: projectRoot,
    touchedFiles: nextTouchedList(activeByWorkspace.get(key), projectRoot, rel, isCodeFile),
  });
}

/** Clears the cached graph snapshot for a workspace so dirty/diagnostic dots update on the next fetch. */
export function invalidateWorkspaceGraph(workspaceRoot: string | undefined): void {
  if (!workspaceRoot) return;
  const entry = activeByWorkspace.get(normRoot(workspaceRoot));
  if (entry) activeByWorkspace.set(normRoot(workspaceRoot), { activeProjectRoot: entry.activeProjectRoot, touchedFiles: entry.touchedFiles });
}

/** Zero-I/O peek of the active project's repo map for bounded proactive context injection. */
export function peekActiveRepoMapSummary(workspaceRoot: string | undefined, maxChars = 460): string | undefined {
  if (!workspaceRoot) return undefined;
  const entry = activeByWorkspace.get(normRoot(workspaceRoot));
  if (!entry) return undefined;
  if (!entry.cachedGraph) {
    const name = path.basename(entry.activeProjectRoot);
    const touched = entry.touchedFiles.slice(0, 5).join(", ");
    const line = `- [repo-map:${name}] file aktif: ${touched || "."} (pakai os_code_navigate / os_repo_map untuk detail caller & tipe)`;
    return line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line;
  }
  const top = entry.cachedGraph.nodes.slice(0, 5).map(n => {
    const flag = n.status === "clean" ? "" : `[${n.status}]`;
    return `${n.path}${flag}(in:${n.inDegree}/out:${n.outDegree})`;
  });
  const line = `- [repo-map:${entry.cachedGraph.projectName}] ${top.join(", ")}`;
  return line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line;
}

/** Projects the current repository snapshot for the active workspace, or returns null before a code file is touched. */
export async function getActiveWorkspaceGraph(
  workspaceRoot: string,
  options: { readonly focusFile?: string | undefined; readonly refresh?: boolean | undefined } = {},
): Promise<{ readonly graph: CodeGraph | null; readonly touchedFiles: readonly string[] }> {
  const key = normRoot(workspaceRoot);
  if (options.refresh) invalidateWorkspaceGraph(workspaceRoot);
  const entry = activeByWorkspace.get(key);
  if (!entry) return { graph: null, touchedFiles: [] };
  const focusFiles = options.focusFile ? [options.focusFile, ...entry.touchedFiles] : entry.touchedFiles;
  const { graph } = await buildRepoMap({
    path: entry.activeProjectRoot,
    focusFiles,
    boundaryRoot: workspaceRoot,
  });
  if (!options.focusFile && activeByWorkspace.get(key) === entry) entry.cachedGraph = graph;
  return { graph, touchedFiles: entry.touchedFiles };
}
