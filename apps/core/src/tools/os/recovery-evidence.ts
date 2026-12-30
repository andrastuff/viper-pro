import { createHash } from "node:crypto";
import path from "node:path";
import { PREVIOUS_FILE_SHA256 } from "./files/edit-revision.js";
import { FileConflictError, NotAGitRepositoryError } from "./tool-error.js";

/**
 * Evidence for the engine's run status, sent as private `_meta` (never shown to the model).
 *  - notExecuted: the shell guard refused the command, or a git probe found no repository; nothing ran;
 *  - checks: IDs of the verifications whose verdict this call reports. The engine clears a failed one only when the same
 *    ID passes later, so an ID is given only when the exit status is the verdict: one plain test/build/lint command.
 *    `check | tail` counts only when it ran with pipefail (see PIPEFAIL). Any other pipe, `;`, `||` or `&` can hide a failure (`npm test | tail` exits 0), so those get no ID.
 *    A file write refused with a conflict is such a check too: "this file gets changed" (see fileChange).
 */
export const RECOVERY_META_KEY = "viper/recovery";
export const NOT_EXECUTED = Symbol("viper.shell.notExecuted");
/** The shell ran `check | tail` with pipefail, so its exit status is the verdict of the check. */
export const PIPEFAIL = Symbol("viper.shell.pipefail");

/** On the result of a worktree removal, or on the error that refused it before anything was removed. */
const WORKTREE_REMOVAL = Symbol("viper.worktree.removal");
interface WorktreeRemoval { readonly target: string; readonly dryRun: boolean }
/** Not enumerable: results are copied and validated as JSON objects, where a symbol key is an error. */
export function markWorktreeRemoval<T extends object>(carrier: T, removal: WorktreeRemoval): T {
  return Object.defineProperty(carrier, WORKTREE_REMOVAL, { value: removal, configurable: true });
}

export interface RecoveryEvidence { readonly notExecuted?: true; readonly checks?: readonly string[] }

const SCRIPT = String.raw`(?:test|build|lint|typecheck|check)(?::[\w:-]+)?`;
const CHECK_RE = new RegExp(String.raw`^(?:npm test|npm run ${SCRIPT}|npx (?:tsc|eslint|vitest|jest)|node (?:--[\w=./-]+ )*--test|(?:python3? -m )?pytest|tsc)(?: [\w@%+=:,./-]+)*$`);
const CD_RE = /^cd ([\w@%+=:,./-]+) && (.+)$/;

function checkId(cwd: string, check: string): string {
  return createHash("sha256").update(`${path.resolve(cwd)}\0${check}`).digest("hex").slice(0, 24);
}

function shellCheck(command: string, cwd: string): string | undefined {
  const trimmed = command.trim();
  if (/[\r\n]/.test(trimmed)) return undefined;
  const plain = trimmed.replace(/[ \t]+/g, " ").replace(/ 2>&1$/, "");
  const cd = CD_RE.exec(plain);
  const text = cd ? cd[2]! : plain;
  if (!CHECK_RE.test(text)) return undefined;
  return checkId(cd ? path.resolve(cwd, cd[1]!) : cwd, text.replace(/^npm test\b/, "npm run test"));
}

const TAIL_RE = /[ \t]*\|[ \t]*tail(?:[ \t]+(?:-n[ \t]*)?-?\d+)?[ \t]*$/;

/** One verification piped into tail only. tail reads all its input, so pipefail cannot fail on a closed pipe (unlike head). */
export function isCheckIntoTail(command: string): boolean {
  return TAIL_RE.test(command) && shellCheck(command.replace(TAIL_RE, ""), ".") !== undefined;
}

function shellEvidence(command: string, cwd: string, result: Record<string, unknown>): RecoveryEvidence | undefined {
  if (result.timedOut === true || result.cancelled === true || typeof result.exitCode !== "number") return undefined;
  const piped = (result as Record<symbol, unknown>)[PIPEFAIL] === true;
  const check = shellCheck(piped ? command.replace(TAIL_RE, "") : command, cwd);
  return check === undefined ? undefined : { checks: [check] };
}

/** The package script a passed check ran in full; a check on selected files is not comparable with it. */
function packageScript(check: Record<string, unknown>): string[] {
  if (check.ok !== true) return [];
  if (typeof check.via === "string") return [check.via];
  return typeof check.name === "string" && check.name.startsWith("script:") ? [`npm run ${check.name.slice("script:".length)}`] : [];
}

function projectCheckEvidence(result: Record<string, unknown>): RecoveryEvidence | undefined {
  const { cwd, checks } = result;
  if (typeof cwd !== "string" || !Array.isArray(checks)) return undefined;
  const ids = (checks as Record<string, unknown>[]).flatMap(packageScript).map(command => checkId(cwd, command));
  return ids.length ? { checks: ids } : undefined;
}

/**
 * A conflict writes nothing, but the edit was still wanted. notExecuted would let any later success (a grep) clear it, so
 * the refusal and a later change of the same file share an ID instead (2026-12-30: a redone edit still ended partial).
 * The ID names the file, not the edit: after two refused edits of one file, one successful change clears both.
 */
function fileChange(file: string): RecoveryEvidence {
  return { checks: [checkId(process.platform === "win32" ? file.toLowerCase() : file, "file-change")] };
}

function fileWriteEvidence(result: Record<string, unknown>): RecoveryEvidence | undefined {
  if (typeof result.path !== "string" || typeof result.sha256 !== "string") return undefined;
  return (result as Record<symbol, unknown>)[PREVIOUS_FILE_SHA256] === result.sha256 ? undefined : fileChange(result.path);
}

/**
 * A refused removal is cleared by a later removal of the same worktree; a refused preview also by a later preview of it.
 * A preview never clears a refused removal: nothing was removed yet.
 */
function worktreeRemovalEvidence(carrier: object, refused: boolean): RecoveryEvidence | undefined {
  const removal = (carrier as Record<symbol, WorktreeRemoval | undefined>)[WORKTREE_REMOVAL];
  if (removal === undefined) return undefined;
  const preview = checkId(removal.target, "worktree-removal-preview");
  if (removal.dryRun) return { checks: [preview] };
  const removed = checkId(removal.target, "worktree-removal");
  return { checks: refused ? [removed] : [preview, removed] };
}

/** Tools whose result alone holds the evidence. */
const RESULT_EVIDENCE: ReadonlyMap<string, (result: Record<string, unknown>) => RecoveryEvidence | undefined> = new Map([
  ["os_project_check", projectCheckEvidence], ["os_file_edit", fileWriteEvidence], ["os_file_write", fileWriteEvidence],
  ["os_git_worktree_remove", result => worktreeRemovalEvidence(result, false)],
]);

export function recoveryEvidenceOf(toolName: string, raw: unknown, args: Record<string, unknown>, workspaceRoot = process.cwd()): RecoveryEvidence | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  if ((raw as Record<symbol, unknown>)[NOT_EXECUTED] === true) return { notExecuted: true };
  const result = raw as Record<string, unknown>;
  const ofResult = RESULT_EVIDENCE.get(toolName);
  if (ofResult) return ofResult(result);
  if (toolName !== "os_shell_exec" || typeof args.command !== "string") return undefined;
  return shellEvidence(args.command, path.resolve(workspaceRoot, typeof args.cwd === "string" ? args.cwd : "."), result);
}

/**
 * A script file run by python_execute: its verdict is whether that script, with the same params, ends without an exception.
 * The content may change in between (that is the fix). Inline code has no identity, and a timeout or a lost kernel throws
 * before this point, so neither gets an ID and both stay failures.
 */
export function pythonScriptEvidence(workspaceRoot: string, args: { readonly project: string; readonly file?: string | undefined; readonly params?: Record<string, unknown> | undefined }, ok: unknown): RecoveryEvidence | undefined {
  if (args.file === undefined || typeof ok !== "boolean") return undefined;
  return { checks: [checkId(path.resolve(workspaceRoot, args.file), `python\0${args.project}\0${JSON.stringify(args.params ?? {})}`)] };
}

/**
 * Looking at or snapshotting a folder that is not a repository does nothing (2026-12-23: 5 correct runs in 14 days ended
 * partial only because of it). Rollback, merge and worktree tools are left out: there the user asked for an effect.
 */
const REPOSITORY_PROBES: ReadonlySet<string> = new Set(["os_git_status", "os_git_diff", "os_git_checkpoint"]);

export function recoveryEvidenceOfError(toolName: string, error: unknown): RecoveryEvidence | undefined {
  if (error instanceof FileConflictError) return fileChange(error.file);
  if (toolName === "os_git_worktree_remove" && error instanceof Error) return worktreeRemovalEvidence(error, true);
  return error instanceof NotAGitRepositoryError && REPOSITORY_PROBES.has(toolName) ? { notExecuted: true } : undefined;
}

export function withRecoveryEvidence<T extends object>(result: T, evidence: RecoveryEvidence | undefined): T & { _meta?: Record<string, unknown> } {
  return evidence === undefined ? result : { ...result, _meta: { [RECOVERY_META_KEY]: evidence } };
}
