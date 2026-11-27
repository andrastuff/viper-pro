import fs from "node:fs";
import path from "node:path";
import { findProjectRoot, sharedTsPool } from "./language-service.js";
import { navigateCode } from "./language-service.js";

const TS_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;
const MAX_POST_EDIT_DIAGS = 5;

/**
 * Bounded, zero-bloat post-edit semantic check: only runs on TS/JS files inside a project with tsconfig.json,
 * returning compact diagnostics ONLY when errors exist (returns undefined when clean).
 */
export async function checkEditedFileDiagnostics(
  workspaceRoot: string | undefined,
  filePath: string,
): Promise<readonly { file: string; line: number; code: string; message: string }[] | undefined> {
  if (!workspaceRoot || !TS_EXT.test(filePath)) return undefined;
  const abs = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(workspaceRoot, filePath);
  const projectRoot = await findProjectRoot(abs, workspaceRoot);
  if (!fs.existsSync(path.join(projectRoot, "tsconfig.json"))) return undefined;
  sharedTsPool.invalidateFile(abs);
  const res = await navigateCode({ path: abs, mode: "diagnostics", boundaryRoot: workspaceRoot });
  const diags = "diagnostics" in res && Array.isArray(res.diagnostics) ? res.diagnostics : [];
  if (diags.length === 0) return undefined;
  return diags.slice(0, MAX_POST_EDIT_DIAGS).map(d => ({
    file: d.file,
    line: d.line,
    code: d.code,
    message: d.message.slice(0, 180),
  }));
}
