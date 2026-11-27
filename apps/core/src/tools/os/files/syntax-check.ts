import ts from "typescript";
import path from "node:path";
import { DetailedToolError } from "../tool-error.js";

const SCRIPT_KINDS: Readonly<Record<string, ts.ScriptKind>> = {
  ".ts": ts.ScriptKind.TS,
  ".mts": ts.ScriptKind.TS,
  ".cts": ts.ScriptKind.TS,
  ".tsx": ts.ScriptKind.TSX,
  ".js": ts.ScriptKind.JS,
  ".jsx": ts.ScriptKind.JSX,
  ".mjs": ts.ScriptKind.JS,
  ".cjs": ts.ScriptKind.JS,
};

function formatTsDiagnostics(source: ts.SourceFile, diags: readonly ts.Diagnostic[]): string {
  return diags.slice(0, 3).map((diag) => {
    const pos = source.getLineAndCharacterOfPosition(diag.start ?? 0);
    const msg = ts.flattenDiagnosticMessageText(diag.messageText, " ");
    return `Line ${pos.line + 1}:${pos.character + 1} - ${msg}`;
  }).join("; ");
}

function checkJsonSyntax(file: string, content: string): void {
  if (/^tsconfig.*\.json$/i.test(path.basename(file))) return;
  try {
    JSON.parse(content);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new DetailedToolError("Syntax check failed: invalid JSON; file was not written", detail);
  }
}

/**
 * Validates syntax in-memory before writing `.ts/.tsx/.js/.jsx/.mjs/.cjs/.json` files atomically to disk.
 */
export function assertValidSyntaxBeforeWrite(file: string, content: string): void {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".json") { checkJsonSyntax(file, content); return; }
  const kind = SCRIPT_KINDS[ext];
  if (kind === undefined) return;
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, kind);
  const diags = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  if (diags.length === 0) return;
  throw new DetailedToolError("Syntax check failed; file was not modified", formatTsDiagnostics(source, diags));
}
