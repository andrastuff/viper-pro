import path from "node:path";
import type ts from "typescript";
import type { CodeGraphNode, NodeStatus } from "./repo-graph.js";

const MAX_SEMANTIC_CHECKS = 20;
const semanticCounts = new WeakMap<ts.Program, WeakMap<ts.SourceFile, number>>();

function semanticCount(program: ts.Program, file: ts.SourceFile): number {
  let counts = semanticCounts.get(program);
  if (!counts) {
    counts = new WeakMap();
    semanticCounts.set(program, counts);
  }
  const known = counts.get(file);
  if (known !== undefined) return known;
  const { declaration, composite } = program.getCompilerOptions();
  // Match LanguageService diagnostics while using the already selected Program.
  const declarations = declaration || composite ? program.getDeclarationDiagnostics(file).length : 0;
  const count = program.getSemanticDiagnostics(file).length + declarations;
  counts.set(file, count);
  return count;
}

export function enrichVisibleSemanticDiags(
  program: ts.Program | undefined,
  projectRoot: string,
  nodes: readonly CodeGraphNode[],
  dirtySet: ReadonlySet<string>,
): CodeGraphNode[] {
  return nodes.map((node, index) => {
    const file = index < MAX_SEMANTIC_CHECKS ? program?.getSourceFile(path.resolve(projectRoot, node.path)) : undefined;
    const count = program && file ? semanticCount(program, file) : 0;
    const diagnosticCount = node.diagnosticCount + count;
    const status: NodeStatus = diagnosticCount > 0 ? "error" : dirtySet.has(node.id) ? "dirty" : "clean";
    return { ...node, diagnosticCount, status };
  });
}
