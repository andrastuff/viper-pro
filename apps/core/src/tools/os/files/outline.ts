import ts from "typescript";
import path from "node:path";
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { boundedRead } from "./read.js";
import { normalizeOsPath } from "../paths.js";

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

function outlinePython(text: string) {
  const lines = text.split(/\r?\n/);
  const rows: SymbolRow[] = [];
  const stack: { indent: number; index: number; isClass: boolean }[] = [];
  let inQuote: string | null = null;
  let lastCodeLine = 1;
  let decorators: number | undefined; // first line of the decorators above the next def/class
  for (let i = 0; i < lines.length && rows.length < 1000; i++) {
    const raw = lines[i]!; const trimmed = raw.trim();
    if (inQuote === null && (!trimmed || trimmed.startsWith("#"))) continue;
    const wasQuoted = inQuote !== null;
    inQuote = toggleTripleQuote(trimmed, inQuote);
    if (wasQuoted || inQuote !== null) continue;
    const indent = raw.length - raw.trimStart().length;
    closeIndented(stack, rows, indent, lastCodeLine);
    lastCodeLine = i + 1;
    if (trimmed.startsWith("@")) { decorators ??= i + 1; continue; }
    const found = pyRow(trimmed, decorators ?? i + 1, indent, stack);
    decorators = undefined;
    if (!found) continue;
    rows.push(found.row);
    stack.push({ indent, index: rows.length - 1, isClass: found.isClass });
  }
  closeIndented(stack, rows, -1, lastCodeLine);
  return { rows, capped: rows.length >= 1000, syntaxErrors: 0 };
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

function parseOutline(file: string, ext: string, text: string) {
  if (TS_KINDS[ext] !== undefined) return outlineTs(file, text, TS_KINDS[ext]!);
  if ([".py", ".pyw", ".pyi"].includes(ext)) return outlinePython(text);
  if ([".md", ".mdx"].includes(ext)) return outlineMarkdown(text);
  throw new Error("Code outline supports TypeScript, JavaScript, Python, and Markdown files");
}

export async function codeOutline(input: { path: string; query?: string | undefined; limit?: number | undefined }) {
  const file = normalizeOsPath(input.path), ext = path.extname(file).toLowerCase();
  const data = await boundedRead(file); validateSource(data);
  const parsed = parseOutline(file, ext, data.bytes.toString("utf8"));
  const query = input.query?.toLowerCase() ?? "";
  const filtered = parsed.rows.filter(row => row.name.toLowerCase().includes(query));
  const limit = Math.min(input.limit ?? 100, 200);
  return {
    path: file, sha256: createHash("sha256").update(data.bytes).digest("hex"), symbols: filtered.slice(0, limit),
    matchedCount: filtered.length, truncated: parsed.capped || filtered.length > limit, syntaxErrors: parsed.syntaxErrors,
    warning: parsed.syntaxErrors ? "Source has syntax errors; outline may be incomplete." : undefined,
  };
}

function validateSource(data: Awaited<ReturnType<typeof boundedRead>>) {
  if (data.partial || !isUtf8(data.bytes) || data.bytes.includes(0)) throw new Error("Code outline requires a complete UTF-8 source file within 2 MiB");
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
