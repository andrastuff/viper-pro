import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { findProjectRoot, navigateCode, sharedTsPool } from "./language-service.js";
import { parseTreeSitterFile, supportsTreeSitter } from "./tree-sitter.js";

const TS_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;
const MAX_POST_EDIT_DIAGS = 5;

async function checkTreeSitterSyntax(abs: string, projectRoot: string) {
  const text = await fsp.readFile(abs, "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  const parsed = await parseTreeSitterFile(abs, text).catch(() => undefined);
  if (!parsed?.syntaxErrors) return undefined;
  return [{ file: path.relative(projectRoot, abs).replace(/\\/g, "/"), line: 1, code: "AST_SYNTAX", message: "Syntax error detected by Tree-sitter AST" }];
}

/**
 * Bounded, zero-bloat post-edit semantic/AST check: returns compact diagnostics ONLY when errors exist.
 */
export async function checkEditedFileDiagnostics(
  workspaceRoot: string | undefined,
  filePath: string,
  syncChanges?: boolean,
  unrestricted?: boolean,
): Promise<readonly { file: string; line: number; code: string; message: string }[] | undefined> {
  if (!workspaceRoot) return undefined;
  const abs = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(workspaceRoot, filePath);
  const boundaryRoot = unrestricted ? undefined : workspaceRoot;
  const projectRoot = await findProjectRoot(abs, boundaryRoot);
  if (supportsTreeSitter(filePath)) return checkTreeSitterSyntax(abs, projectRoot);
  if (!TS_EXT.test(filePath) || !fs.existsSync(path.join(projectRoot, "tsconfig.json"))) return undefined;
  sharedTsPool.invalidateFile(abs);
  const res = await navigateCode({ path: abs, mode: "diagnostics", boundaryRoot, syncChanges });
  const diags = "diagnostics" in res && Array.isArray(res.diagnostics) ? res.diagnostics : [];
  if (diags.length === 0) return undefined;
  return diags.slice(0, MAX_POST_EDIT_DIAGS).map(d => ({
    file: d.file, line: d.line, code: d.code, message: d.message.slice(0, 180),
  }));
}
