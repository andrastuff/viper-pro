import path from "node:path";
import { baseToolName, normalizedPath, type ToolStepRecord } from "./thrashing-guard.js";

/** Supersede: an old file read is replaced only when a newer copy of the SAME range exists or the file was edited since. */
const FILE_READ_TOOLS = new Set(["os_file_read"]);
export const FILE_WRITE_TOOLS = new Set(["os_file_write", "os_file_edit"]);
export const CODE_FILE_EXT = /\.(?:[cm]?ts|tsx|[cm]?js|jsx|py|go|rs|php|java|rb|cs|c|cpp|h|hpp|kt|swift|dart)$/i;
const CODE_CONFIG_JSON = /(?:^|\/)(?:package|tsconfig(?:\.[^/]+)?|jsconfig)\.json$/i;
/** Artifact folders are ignored only at the workspace root (or a Viper worktree's root): `src/output/x.ts` is real code. */
const IGNORED_ROOT_PATH = /^(?:output|artifacts|\.viper|tmp)\/|^projects\/[^/]+\/(?:output\/|(?:findings|report)[^/]*\.json$)/i;
const NODE_MODULES = /(?:^|\/)node_modules\//i;
const WORKTREE_PREFIX = /^\.viper\/worktrees\/[^/]+\//i;

function workspaceRelative(filePath: string, root?: string): string {
  const relative = root && path.isAbsolute(filePath) ? path.relative(root, filePath) : filePath;
  const normalized = relative.replace(/\\/g, "/").replace(/^\.\//, "");
  return normalized.startsWith("../") ? filePath.replace(/\\/g, "/") : normalized.replace(WORKTREE_PREFIX, "");
}

/** Returns true only for workspace code or build-config files that warrant os_project_check verification. */
export function isTrackableCodeFile(filePath: string, root?: string): boolean {
  const normalized = workspaceRelative(filePath, root);
  if (!normalized || NODE_MODULES.test(normalized) || IGNORED_ROOT_PATH.test(normalized)) return false;
  return CODE_FILE_EXT.test(normalized) || CODE_CONFIG_JSON.test(normalized);
}

export function isVerificationCommand(step: ToolStepRecord): boolean {
  const name = baseToolName(step.call.name);
  if (name === "os_project_check") return step.logicalOk && step.result?.outcome !== "unknown";
  if ((name !== "os_shell_exec" && name !== "sandbox_exec") || !step.logicalOk) return false;
  const cmd = String(step.call.arguments.command ?? "");
  return /\b(typecheck|tsc|vitest|pytest|eslint|mypy|ruff|flake8|py_compile|node\s+--check|node\s+.*--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|lint|build)|cargo\s+(?:test|check)|go\s+(?:test|vet|build))\b/i.test(cmd);
}

/** A language-specific check (py_compile, ruff, cargo, go, node --check) verifies only files of its language; others verify all. */
const LANGUAGE_CHECKS: readonly (readonly [RegExp, RegExp])[] = [
  [/\b(?:py_compile|pytest|mypy|ruff|flake8)\b/i, /\.py$/i],
  [/\bcargo\s+(?:test|check)\b/i, /\.rs$/i],
  [/\bgo\s+(?:test|vet|build)\b/i, /\.go$/i],
  [/\bnode\s+--check\b/i, /\.[cm]?js$/i],
];

function checkDirectories(step: ToolStepRecord) {
  const content = step.result?.content;
  const block = Array.isArray(content) ? content.find(item => item.type === "json") : undefined;
  const data = block?.data as Record<string, unknown> | undefined;
  const requested = normalizedPath(step.call.arguments.cwd);
  const actual = normalizedPath(data?.cwd);
  const dirs = [normalizedPath(data?.workspaceCwd), actual, requested].filter((dir): dir is string => !!dir);
  return { absolute: dirs.find(dir => path.win32.isAbsolute(dir)), relative: dirs.find(dir => !path.win32.isAbsolute(dir)) };
}

/** Keep worktree prefixes distinct. Never resolve a relative history path against the host's process.cwd(). */
function inCheckedDirectory(file: string, dirs: ReturnType<typeof checkDirectories>): boolean {
  const dir = path.win32.isAbsolute(file) ? dirs.absolute : dirs.relative;
  if (!dir) return true; // Older or compacted histories may have no comparable directory.
  const windows = /^[A-Za-z]:\/|^\/\//.test(dir) || (process.platform === "win32" && !dir.startsWith("/"));
  const normalize = (value: string) => path.posix.normalize(windows ? value.toLowerCase() : value).replace(/\/$/, "");
  const child = normalize(file), parent = normalize(dir);
  return parent === "." ? !child.startsWith("../") : child.startsWith(parent + "/");
}

/** Removes the files a passing verification step covers. Call only when isVerificationCommand(step) is true. */
export function clearVerified(dirty: Set<string>, step: ToolStepRecord): void {
  if (baseToolName(step.call.name) === "os_project_check") {
    const dirs = checkDirectories(step);
    for (const file of dirty) if (inCheckedDirectory(file, dirs)) dirty.delete(file);
    return;
  }
  const command = String(step.call.arguments.command ?? "");
  const scope = LANGUAGE_CHECKS.find(([check]) => check.test(command))?.[1];
  if (scope === undefined) { dirty.clear(); return; }
  for (const file of [...dirty]) if (scope.test(file)) dirty.delete(file);
}

/** A script that ran to the end through python_execute was checked by running it: no pytest nudge for that file. */
export function clearExecutedScript(dirty: Set<string>, step: ToolStepRecord): void {
  if (baseToolName(step.call.name) !== "python_execute" || !step.logicalOk) return;
  const file = normalizedPath(step.call.arguments.file);
  if (file) dirty.delete(file);
}

function recordReadStep(
  step: ToolStepRecord,
  file: string,
  lastReadByFile: Map<string, { msgIndex: number; file: string }>,
  superseded: Map<number, string>,
) {
  // Only a read of the SAME range replaces an older copy: reading lines 100-150 must not erase lines 1-50.
  const args = step.call.arguments as Record<string, unknown>;
  const key = `${file}#${String(args.startLine ?? args.offset ?? "")}-${String(args.endLine ?? args.limit ?? "")}`;
  const prev = lastReadByFile.get(key);
  if (prev) superseded.set(prev.msgIndex, `[Superseded: file ${file} was re-read at step #${step.callIndex}.]`);
  lastReadByFile.set(key, { msgIndex: step.msgIndex, file });
}

function recordWriteStep(
  step: ToolStepRecord,
  file: string,
  lastReadByFile: Map<string, { msgIndex: number; file: string }>,
  superseded: Map<number, string>,
  dirty: Set<string>,
) {
  if (isTrackableCodeFile(file)) dirty.add(file);
  for (const [key, prev] of [...lastReadByFile]) {
    if (prev.file !== file) continue;
    superseded.set(prev.msgIndex, `[Superseded: file ${file} was changed at step #${step.callIndex}; re-read it if you need the latest content.]`);
    lastReadByFile.delete(key);
  }
}

export function findSupersededReadsAndDirty(steps: readonly ToolStepRecord[]) {
  const lastReadByFile = new Map<string, { msgIndex: number; file: string }>();
  const superseded = new Map<number, string>();
  const dirty = new Set<string>();
  for (const step of steps) {
    if (isVerificationCommand(step)) clearVerified(dirty, step);
    clearExecutedScript(dirty, step);
    const file = normalizedPath(step.call.arguments.path);
    if (!file || !step.logicalOk) continue;
    const name = baseToolName(step.call.name);
    if (FILE_READ_TOOLS.has(name)) recordReadStep(step, file, lastReadByFile, superseded);
    if (FILE_WRITE_TOOLS.has(name)) recordWriteStep(step, file, lastReadByFile, superseded, dirty);
  }
  return { superseded, dirtyFiles: [...dirty] };
}
