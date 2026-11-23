import ts from "typescript";
import path from "node:path";
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { boundedRead } from "./read.js";
import { normalizeOsPath } from "../paths.js";
interface SymbolRow { name: string; kind: string; startLine: number; endLine: number; exported: boolean }
export async function codeOutline(input: { path: string; query?: string | undefined; limit?: number | undefined }) {
  const file = normalizeOsPath(input.path), ext = path.extname(file).toLowerCase();
  const kinds: Record<string, ts.ScriptKind> = { ".ts": ts.ScriptKind.TS, ".mts": ts.ScriptKind.TS, ".cts": ts.ScriptKind.TS,
    ".tsx": ts.ScriptKind.TSX, ".js": ts.ScriptKind.JS, ".jsx": ts.ScriptKind.JSX, ".mjs": ts.ScriptKind.JS, ".cjs": ts.ScriptKind.JS };
  if (kinds[ext] === undefined) throw new Error("Code outline supports JavaScript and TypeScript files only");
  const data = await boundedRead(file); validateSource(data);
  const source = ts.createSourceFile(file, data.bytes.toString("utf8"), ts.ScriptTarget.Latest, true, kinds[ext]);
  const rows: SymbolRow[] = []; let scanned = 0, capped = false;
  const visit = (node: ts.Node) => {
    if (++scanned > 100000 || rows.length >= 1000) { capped = true; return; }
    const row = symbol(source, node); if (row) rows.push(row);
    if (!capped) ts.forEachChild(node, visit);
  };
  visit(source);
  const query = input.query?.toLowerCase() ?? "", filtered = rows.filter(row => row.name.toLowerCase().includes(query));
  const limit = Math.min(input.limit ?? 100, 200);
  const diagnostics = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  return { path: file, sha256: createHash("sha256").update(data.bytes).digest("hex"), symbols: filtered.slice(0, limit),
    matchedCount: filtered.length, truncated: capped || filtered.length > limit, syntaxErrors: diagnostics.length,
    warning: diagnostics.length ? "Source has syntax errors; outline may be incomplete." : undefined };
}
function validateSource(data: Awaited<ReturnType<typeof boundedRead>>) {
  if (data.partial || !isUtf8(data.bytes) || data.bytes.includes(0)) throw new Error("Code outline requires a complete UTF-8 source file within 2 MiB");
}
function symbol(source: ts.SourceFile, node: ts.Node): SymbolRow | undefined {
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
