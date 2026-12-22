import ts from "typescript";
import path from "node:path";
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { boundedRead } from "./read-source.js";
import { normalizeOsPath } from "../paths.js";
import { DetailedToolError } from "../tool-error.js";
import { parseTreeSitterFile, supportsTreeSitter } from "../code/tree-sitter.js";

interface SymbolRow { name: string; kind: string; startLine: number; endLine: number; exported: boolean }

const TS_KINDS: Record<string, ts.ScriptKind> = {
  ".ts": ts.ScriptKind.TS, ".mts": ts.ScriptKind.TS, ".cts": ts.ScriptKind.TS,
  ".tsx": ts.ScriptKind.TSX, ".js": ts.ScriptKind.JS, ".jsx": ts.ScriptKind.JSX,
  ".mjs": ts.ScriptKind.JS, ".cjs": ts.ScriptKind.JS,
};

function outlineTs(file: string, text: string, kind: ts.ScriptKind) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const rows: SymbolRow[] = [];
  let scanned = 0; let capped = false;
  const visit = (node: ts.Node) => {
    if (++scanned > 100000 || rows.length >= 1000) { capped = true; return; }
    const row = tsSymbol(source, node);
    if (row) rows.push(row);
    if (!capped) ts.forEachChild(node, visit);
  };
  visit(source);
  const diagnostics = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  return { rows, capped, syntaxErrors: diagnostics.length };
}

function toggleTripleQuote(line: string, quote: string | null): string | null {
  let state = quote;
  for (let i = 0; i < line.length - 2; i++) {
    const tri = line.slice(i, i + 3);
    if (tri === '"""' || tri === "'''") {
      if (state === null) state = tri;
      else if (state === tri) state = null;
      i += 2;
    }
  }
  return state;
}

function closeIndented(stack: { indent: number; index: number; isClass: boolean }[], rows: SymbolRow[], indent: number, endLine: number) {
  while (stack.length && stack.at(-1)!.indent >= indent) {
    const popped = stack.pop()!;
    rows[popped.index]!.endLine = Math.max(rows[popped.index]!.startLine, endLine);
  }
}

function pyRow(trimmed: string, lineNum: number, indent: number, stack: { isClass: boolean }[]): { row: SymbolRow; isClass: boolean } | undefined {
  const match = /^(async\s+def|def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(trimmed);
  if (!match) return undefined;
  const isClass = match[1] === "class";
  // A method is a def directly inside a class; a def nested in a method is a plain (local) function.
  const kind = isClass ? "ClassDeclaration" : stack.at(-1)?.isClass ? "MethodDeclaration" : "FunctionDeclaration";
  return { isClass, row: { name: match[2]!.slice(0, 200), kind, startLine: lineNum, endLine: lineNum, exported: indent === 0 && !match[2]!.startsWith("_") } };
}

interface PyScan {
  readonly rows: SymbolRow[];
  readonly stack: { indent: number; index: number; isClass: boolean }[];
  inQuote: string | null;
  lastCodeLine: number;
  /** First line of the decorators above the next def/class. */
  decorators: number | undefined;
}

/** True when the line is code (not blank, a comment, or inside/opening a triple-quoted string). */
function pyCodeLine(scan: PyScan, trimmed: string): boolean {
  if (scan.inQuote === null && (!trimmed || trimmed.startsWith("#"))) return false;
  const wasQuoted = scan.inQuote !== null;
  scan.inQuote = toggleTripleQuote(trimmed, scan.inQuote);
  return !wasQuoted && scan.inQuote === null;
}

function pyLine(scan: PyScan, raw: string, lineNum: number) {
  const trimmed = raw.trim();
  if (!pyCodeLine(scan, trimmed)) return;
  const indent = raw.length - raw.trimStart().length;
  closeIndented(scan.stack, scan.rows, indent, scan.lastCodeLine);
  scan.lastCodeLine = lineNum;
  if (trimmed.startsWith("@")) { scan.decorators ??= lineNum; return; }
  const found = pyRow(trimmed, scan.decorators ?? lineNum, indent, scan.stack);
  scan.decorators = undefined;
  if (!found) return;
  scan.rows.push(found.row);
  scan.stack.push({ indent, index: scan.rows.length - 1, isClass: found.isClass });
}

function outlinePython(text: string) {
  const lines = text.split(/\r?\n/);
  const scan: PyScan = { rows: [], stack: [], inQuote: null, lastCodeLine: 1, decorators: undefined };
  for (let i = 0; i < lines.length && scan.rows.length < 1000; i++) pyLine(scan, lines[i]!, i + 1);
  closeIndented(scan.stack, scan.rows, -1, scan.lastCodeLine);
  return { rows: scan.rows, capped: scan.rows.length >= 1000, syntaxErrors: 0 };
}

function closeHeadings(stack: { level: number; index: number }[], rows: SymbolRow[], level: number, endLine: number) {
  while (stack.length && stack.at(-1)!.level >= level) {
    const prev = stack.pop()!;
    rows[prev.index]!.endLine = Math.max(rows[prev.index]!.startLine, endLine);
  }
}

function outlineMarkdown(text: string) {
  const lines = text.split(/\r?\n/);
  const lastLine = Math.max(1, lines.length - (text.endsWith("\n") ? 1 : 0));
  const rows: SymbolRow[] = [];
  const stack: { level: number; index: number }[] = [];
  let fence = "";
  for (let i = 0; i < lines.length && rows.length < 1000; i++) {
    const trimmed = lines[i]!.trim();
    const fenceMatch = /^(```+|~~~+)/.exec(trimmed);
    if (fenceMatch) { fence = fence ? (trimmed.startsWith(fence[0]!) ? "" : fence) : fenceMatch[1]!; continue; }
    if (fence) continue;
    const match = /^(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/.exec(trimmed);
    if (!match) continue;
    const level = match[1]!.length;
    closeHeadings(stack, rows, level, i);
    rows.push({ name: match[2]!.slice(0, 200), kind: `Heading${level}`, startLine: i + 1, endLine: lastLine, exported: level <= 2 });
    stack.push({ level, index: rows.length - 1 });
  }
  return { rows, capped: rows.length >= 1000, syntaxErrors: 0 };
}

async function parseOutline(file: string, ext: string, text: string) {
  if (TS_KINDS[ext] !== undefined) return outlineTs(file, text, TS_KINDS[ext]!);
  if (supportsTreeSitter(file)) {
    const ast = await parseTreeSitterFile(file, text).catch(() => undefined);
    if (ast) return { rows: [...ast.symbols], capped: ast.capped, syntaxErrors: ast.syntaxErrors };
  }
  if ([".py", ".pyw", ".pyi"].includes(ext)) return outlinePython(text);
  if ([".md", ".mdx"].includes(ext)) return outlineMarkdown(text);
  throw new UnsupportedOutlineError(ext);
}

/**
 * A data/text file (.json, .yaml, .txt ...) has no code outline. This used to throw an Error that surfaced to the model as the
 * opaque EXECUTION_FAILED and marked an otherwise correct run `partial` (2026-12-22 bench: a correct answer was relabelled
 * after one outline call on a .json file). It is a normal answer ("no symbols, use these tools"), not a failure.
 */
class UnsupportedOutlineError extends DetailedToolError {
  constructor(readonly ext: string) {
    super("Unsupported file type", `No code outline for ${ext || "this"} files; use os_grep (pattern search) or os_file_read (line range).`);
  }
}

export async function codeOutline(input: { path: string; query?: string | undefined; limit?: number | undefined }) {
  const file = normalizeOsPath(input.path);
  const data = await boundedRead(file);
  let parsed;
  try { parsed = await parseSourceOutline(file, data); }
  catch (error) {
    if (!(error instanceof UnsupportedOutlineError)) throw error;
    return { path: file, sha256: createHash("sha256").update(data.bytes).digest("hex"), symbols: [], matchedCount: 0, truncated: false,
      syntaxErrors: 0, supported: false, hint: error.detail };
  }
  const query = input.query?.toLowerCase() ?? "";
  const filtered = parsed.rows.filter(row => row.name.toLowerCase().includes(query));
  const limit = Math.min(input.limit ?? 100, 200);
  return {
    path: file, sha256: createHash("sha256").update(data.bytes).digest("hex"), symbols: filtered.slice(0, limit),
    matchedCount: filtered.length, truncated: parsed.capped || filtered.length > limit, syntaxErrors: parsed.syntaxErrors,
    warning: parsed.syntaxErrors ? "Source has syntax errors; outline may be incomplete." : undefined,
  };
}

async function parseSourceOutline(file: string, data: Awaited<ReturnType<typeof boundedRead>>) {
  if (data.partial || !isUtf8(data.bytes) || data.bytes.includes(0)) throw new DetailedToolError("Unreadable source", "Code outline needs a complete UTF-8 text file within 2 MiB; use os_grep or os_file_read with a line range.");
  return parseOutline(file, path.extname(file).toLowerCase(), data.bytes.toString("utf8"));
}

export async function outlineSymbolRange(file: string, data: Awaited<ReturnType<typeof boundedRead>>, symbol: string) {
  const { rows, capped } = await parseSourceOutline(file, data);
  const matches = rows.filter(row => row.name === symbol);
  if (matches.length === 1 && !capped) return matches[0]!;
  const locations = matches.slice(0, 8).map(row => `${row.startLine}..${row.endLine}`).join(", ");
  const detail = locations ? `Candidate ranges: ${locations}. ` : "";
  throw new DetailedToolError("Invalid symbol selection",
    `Cannot locate a unique declaration. ${detail}Use os_grep or an explicit line range.`);
}

function tsSymbol(source: ts.SourceFile, node: ts.Node): SymbolRow | undefined {
  if (!isDeclaration(node)) return undefined;
  const named = node as ts.NamedDeclaration, name = named.name?.getText(source) ?? (ts.isConstructorDeclaration(node) ? "constructor" : "");
  if (!name || name.length > 200) return undefined;
  return { name, kind: ts.SyntaxKind[node.kind], startLine: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
    endLine: source.getLineAndCharacterOfPosition(node.end).line + 1, exported: ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) };
}

function isDeclaration(node: ts.Node) {
  return ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)
    || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isVariableDeclaration(node);
}
