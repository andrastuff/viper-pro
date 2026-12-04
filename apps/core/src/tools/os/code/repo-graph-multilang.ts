import fs from "node:fs/promises";
import path from "node:path";
import { parseTreeSitterFile, supportsTreeSitter, treeSitterLanguageFor } from "./tree-sitter.js";

const IGNORED_DIRS = new Set(["node_modules", ".git", ".next", ".venv", "venv", "target", "vendor", "dist", "build", ".viper", ".viper-cache", "__pycache__", "coverage"]);
const MAX_MULTI_FILES = 300;
const FILE_READ_BATCH = 4;
const MAX_FILE_BYTES = 512 * 1024;

export interface MultiLangNode {
  readonly id: string;
  readonly exports: readonly string[];
  readonly syntaxErrors: number;
  readonly imports: readonly string[];
}

interface CachedAstEntry {
  readonly revision: string;
  readonly exports: readonly string[];
  readonly imports: readonly string[];
  readonly syntaxErrors: number;
}

const astCache = new Map<string, CachedAstEntry>();

function toUnixRel(root: string, abs: string): string {
  return path.relative(root, abs).replace(/\\/g, "/");
}

async function scanMultiLangFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const stack = [root];
  while (stack.length && out.length < MAX_MULTI_FILES) {
    const dir = stack.pop()!;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) stack.push(full);
      } else if (entry.isFile() && supportsTreeSitter(entry.name)) {
        out.push(full);
        if (out.length >= MAX_MULTI_FILES) break;
      }
    }
  }
  return out;
}

function cachePutAst(abs: string, entry: CachedAstEntry): void {
  if (!astCache.has(abs) && astCache.size >= 600) {
    const first = astCache.keys().next().value;
    if (first !== undefined) astCache.delete(first);
  }
  astCache.set(abs, entry);
}

async function parseCached(abs: string): Promise<CachedAstEntry | undefined> {
  const st = await fs.stat(abs).catch(() => undefined);
  if (!st?.isFile() || st.size > MAX_FILE_BYTES) return undefined;
  const revision = `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
  const cached = astCache.get(abs);
  if (cached?.revision === revision) return cached;
  const text = await fs.readFile(abs, "utf8").catch(() => undefined);
  const parsed = text === undefined ? undefined : await parseTreeSitterFile(abs, text);
  if (!parsed) return undefined;
  const topExports = parsed.symbols.filter(s => s.exported).map(s => s.name);
  const symbols = topExports.length ? topExports : parsed.symbols.map(s => s.name);
  const entry: CachedAstEntry = { revision, exports: symbols.slice(0, 12), imports: parsed.imports, syntaxErrors: parsed.syntaxErrors };
  cachePutAst(abs, entry);
  return entry;
}

function candidatePathsFor(lang: string, spec: string, importerRel: string): string[] {
  const baseDir = path.posix.dirname(importerRel);
  if (lang === "python") {
    const dots = /^\.+/.exec(spec)?.[0].length ?? 0;
    const modPath = spec.slice(dots).replace(/\./g, "/");
    const relRoot = dots > 1 ? path.posix.join(baseDir, "../".repeat(dots - 1)) : (dots === 1 ? baseDir : "");
    const joined = modPath ? path.posix.normalize(relRoot ? `${relRoot}/${modPath}` : modPath) : relRoot;
    return [`${joined}.py`, `${joined}/__init__.py`, `src/${joined}.py`, `src/${joined}/__init__.py`];
  }
  if (lang === "rust") {
    const clean = spec.replace(/^crate::/, "").replace(/::\*$/, "").replace(/::/g, "/");
    return [`src/${clean}.rs`, `src/${clean}/mod.rs`, path.posix.join(baseDir, `${clean}.rs`), path.posix.join(baseDir, `${clean}/mod.rs`)];
  }
  const rel = path.posix.normalize(path.posix.join(baseDir, spec));
  return [rel, `${rel}.rb`, `${rel}.php`, `${rel}.h`, `${rel}.hpp`, `${rel}.cpp`];
}

function resolveImportToIds(lang: string, spec: string, importerRel: string, idSet: ReadonlySet<string>): string[] {
  if (lang === "go") {
    const norm = spec.replace(/^\.\//, "");
    return [...idSet].filter(id => id.endsWith(".go") && path.posix.dirname(id).endsWith(norm)).slice(0, 4);
  }
  for (const cand of candidatePathsFor(lang, spec, importerRel)) {
    const clean = cand.replace(/^\.\//, "");
    if (idSet.has(clean)) return [clean];
  }
  return [];
}

/** Collects Tree-sitter multi-language AST nodes and intra-project dependency edges under projectRoot. */
export async function collectMultiLangGraph(projectRoot: string, existingIds: ReadonlySet<string>) {
  const files = await scanMultiLangFiles(projectRoot);
  const parsedList: MultiLangNode[] = [];
  const allIds = new Set(existingIds);

  const candidates = files.map(abs => ({ abs, id: toUnixRel(projectRoot, abs) }))
    .filter(file => !existingIds.has(file.id));
  for (let offset = 0; offset < candidates.length; offset += FILE_READ_BATCH) {
    const batch = await Promise.all(candidates.slice(offset, offset + FILE_READ_BATCH).map(async ({ abs, id }) =>
      ({ id, entry: await parseCached(abs) })));
    for (const { id, entry } of batch) {
      if (!entry) continue;
      allIds.add(id);
      parsedList.push({ id, exports: entry.exports, syntaxErrors: entry.syntaxErrors, imports: entry.imports });
    }
  }

  const edges: { from: string; to: string }[] = [];
  for (const node of parsedList) {
    const lang = treeSitterLanguageFor(node.id);
    if (!lang) continue;
    for (const spec of node.imports) {
      for (const target of resolveImportToIds(lang, spec, node.id, allIds)) {
        if (target !== node.id) edges.push({ from: node.id, to: target });
      }
    }
  }
  return { nodes: parsedList, edges };
}
