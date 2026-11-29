import path from "node:path";
import { createRequire } from "node:module";
import type Parser from "web-tree-sitter";

export interface AstSymbolRow {
  name: string;
  kind: string;
  startLine: number;
  endLine: number;
  exported: boolean;
}

export interface AstFileInfo {
  readonly symbols: readonly AstSymbolRow[];
  readonly imports: readonly string[];
  readonly syntaxErrors: number;
  readonly capped: boolean;
}

const EXT_TO_LANG: Readonly<Record<string, string>> = {
  ".py": "python", ".pyw": "python", ".pyi": "python",
  ".go": "go",
  ".rs": "rust",
  ".php": "php",
  ".java": "java",
  ".c": "c", ".h": "c",
  ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".hh": "cpp",
  ".cs": "c_sharp",
  ".rb": "ruby",
  ".kt": "kotlin", ".kts": "kotlin",
  ".swift": "swift",
  ".dart": "dart",
};

const KIND_MAP: Readonly<Record<string, string>> = {
  function_definition: "FunctionDeclaration",
  function_declaration: "FunctionDeclaration",
  function_item: "FunctionDeclaration",
  method_definition: "MethodDeclaration",
  method_declaration: "MethodDeclaration",
  class_definition: "ClassDeclaration",
  class_declaration: "ClassDeclaration",
  class: "ClassDeclaration",
  struct_item: "StructDeclaration",
  struct_specifier: "StructDeclaration",
  type_spec: "TypeAliasDeclaration",
  interface_declaration: "InterfaceDeclaration",
  trait_item: "InterfaceDeclaration",
  protocol_declaration: "InterfaceDeclaration",
  enum_item: "EnumDeclaration",
  enum_declaration: "EnumDeclaration",
  enum_specifier: "EnumDeclaration",
  mod_item: "ModuleDeclaration",
  module: "ModuleDeclaration",
};

const TS_OR_JS_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;
const require = createRequire(import.meta.url);

let parserCtorPromise: Promise<typeof Parser> | undefined;
let sharedParser: Parser | undefined;
const langCache = new Map<string, Promise<Parser.Language>>();

function wasmDir(): string {
  return path.join(path.dirname(require.resolve("tree-sitter-wasms/package.json")), "out");
}

async function getParserCtor(): Promise<typeof Parser> {
  if (!parserCtorPromise) {
    parserCtorPromise = import("web-tree-sitter").then(async mod => {
      const Ctor = (mod.default ?? mod) as unknown as typeof Parser;
      await Ctor.init();
      return Ctor;
    });
  }
  return parserCtorPromise;
}

async function getLanguage(lang: string): Promise<Parser.Language> {
  let cached = langCache.get(lang);
  if (!cached) {
    cached = getParserCtor().then(Ctor => Ctor.Language.load(path.join(wasmDir(), `tree-sitter-${lang}.wasm`)));
    langCache.set(lang, cached);
  }
  return cached;
}

export function treeSitterLanguageFor(filePath: string): string | undefined {
  return EXT_TO_LANG[path.extname(filePath).toLowerCase()];
}

export function supportsTreeSitter(filePath: string): boolean {
  return treeSitterLanguageFor(filePath) !== undefined;
}

export function isSupportedCodeFile(filePath: string): boolean {
  return TS_OR_JS_EXT.test(filePath) || supportsTreeSitter(filePath);
}

const IDENT_TYPES = new Set(["identifier", "type_identifier", "field_identifier", "constant"]);
const TOP_LEVEL_PARENTS = new Set(["program", "translation_unit"]);
const PY_MODULE_PARENTS = new Set(["module", "decorated_definition"]);
const DIRECT_PATH_IMPORTS = new Set(["import_spec", "preproc_include", "namespace_use_clause", "use_declaration"]);
const DECL_IMPORTS = new Set(["import_declaration", "using_directive"]);

function findDeclaratorName(node: Parser.SyntaxNode | null, depth = 0): string {
  if (!node || depth > 4) return "";
  if (IDENT_TYPES.has(node.type)) return node.text;
  const byName = node.childForFieldName("name") ?? node.childForFieldName("declarator");
  if (byName) return findDeclaratorName(byName, depth + 1);
  for (const child of node.namedChildren) {
    const found = findDeclaratorName(child, depth + 1);
    if (found) return found;
  }
  return "";
}

function symbolName(node: Parser.SyntaxNode): string {
  const direct = node.childForFieldName("name") ?? node.childForFieldName("declarator");
  if (direct) return findDeclaratorName(direct);
  const ident = node.namedChildren.find(c => IDENT_TYPES.has(c.type));
  return ident?.text ?? "";
}

function isExportedSymbol(lang: string, name: string, node: Parser.SyntaxNode): boolean {
  const parentType = node.parent?.type ?? "";
  if (lang === "go") return /^[A-Z]/.test(name);
  if (lang === "python") return !name.startsWith("_") && PY_MODULE_PARENTS.has(parentType);
  if (lang === "rust") return /\bpub\b/.test(node.text.slice(0, 48));
  if (TOP_LEVEL_PARENTS.has(parentType)) return true;
  return /\b(?:public|export)\b/.test(node.text.slice(0, 48));
}

function cleanSpec(raw: string): string {
  return raw.trim().replace(/^["'<`]|["'>`]$/g, "");
}

function extractPythonImport(node: Parser.SyntaxNode): string[] {
  if (node.type === "import_from_statement") {
    const mod = node.childForFieldName("module_name")?.text;
    return mod ? [mod] : [];
  }
  if (node.type !== "import_statement") return [];
  return node.namedChildren
    .filter(c => c.type === "dotted_name" || c.type === "aliased_import")
    .map(c => c.childForFieldName("name")?.text ?? c.text)
    .filter(Boolean);
}

function extractRubyRequire(node: Parser.SyntaxNode): string[] {
  if (node.type !== "call") return [];
  const fn = node.childForFieldName("method")?.text;
  if (fn !== "require" && fn !== "require_relative") return [];
  const arg = cleanSpec(node.childForFieldName("arguments")?.namedChildren[0]?.text ?? "");
  return arg ? [arg] : [];
}

function extractDirectImport(node: Parser.SyntaxNode): string[] {
  const pathNode = node.childForFieldName("path") ?? node.childForFieldName("argument");
  const target = cleanSpec(pathNode?.text ?? node.namedChildren[0]?.text ?? "");
  return target ? [target] : [];
}

function extractDeclImport(node: Parser.SyntaxNode): string[] {
  const cleaned = node.text.replace(/^(?:import|using)\s+/, "").replace(/[;\s]+$/, "");
  return cleaned ? [cleaned] : [];
}

function extractRustMod(node: Parser.SyntaxNode): string[] {
  if (node.type !== "mod_item" || node.childForFieldName("body")) return [];
  const modName = node.childForFieldName("name")?.text;
  return modName ? [modName] : [];
}

function importFromNode(lang: string, node: Parser.SyntaxNode): string[] {
  if (lang === "python") return extractPythonImport(node);
  if (lang === "ruby") return extractRubyRequire(node);
  if (lang === "rust" && node.type === "mod_item") return extractRustMod(node);
  if (DIRECT_PATH_IMPORTS.has(node.type)) return extractDirectImport(node);
  if (DECL_IMPORTS.has(node.type)) return extractDeclImport(node);
  return [];
}

function mappedKindFor(lang: string, node: Parser.SyntaxNode): string | undefined {
  if (lang === "python" && node.type === "function_definition" && node.parent?.parent?.type === "class_definition") {
    return "MethodDeclaration";
  }
  return KIND_MAP[node.type];
}

/** The symbol a node declares (function, class, ...), if any; a decorated Python definition starts at its decorator. */
function symbolRow(lang: string, node: Parser.SyntaxNode): AstSymbolRow | undefined {
  const kind = mappedKindFor(lang, node);
  if (!kind) return undefined;
  const name = symbolName(node).slice(0, 200);
  if (!name) return undefined;
  const startNode = lang === "python" && node.parent?.type === "decorated_definition" ? node.parent : node;
  return { name, kind, startLine: startNode.startPosition.row + 1, endLine: node.endPosition.row + 1, exported: isExportedSymbol(lang, name, node) };
}

function walkAst(root: Parser.SyntaxNode, lang: string): AstFileInfo {
  const symbols: AstSymbolRow[] = [];
  const imports: string[] = [];
  const stack: Parser.SyntaxNode[] = [root];
  let visited = 0;

  while (stack.length && visited < 80_000 && symbols.length < 1000) {
    const node = stack.pop()!;
    visited += 1;
    const symbol = symbolRow(lang, node);
    if (symbol) symbols.push(symbol);
    imports.push(...importFromNode(lang, node));
    for (let i = node.namedChildren.length - 1; i >= 0; i--) stack.push(node.namedChildren[i]!);
  }
  return {
    symbols,
    imports: [...new Set(imports)],
    syntaxErrors: root.hasError() ? 1 : 0,
    capped: visited >= 80_000 || symbols.length >= 1000,
  };
}

/** Parses non-TS/JS source via web-tree-sitter WASM grammars and extracts AST symbols, imports & syntax health. */
export async function parseTreeSitterFile(filePath: string, text: string): Promise<AstFileInfo | undefined> {
  const langName = treeSitterLanguageFor(filePath);
  if (!langName) return undefined;
  const Ctor = await getParserCtor();
  sharedParser ??= new Ctor();
  sharedParser.setLanguage(await getLanguage(langName));
  const tree = sharedParser.parse(text);
  try {
    return walkAst(tree.rootNode, langName);
  } finally {
    tree.delete();
  }
}
