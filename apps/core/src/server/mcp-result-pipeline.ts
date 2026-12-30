import path from "node:path";
import { isPathInside } from "../tools/os/paths.js";
import { boundMcpResult, resolveMcpResultLimit } from "./mcp-output.js";
import { compactProjectChecks, isDiagnosticFindingOnly, isPytestSkippedOnly, PYTEST_SKIPPED_NOTE } from "../tools/os/check-outcome.js";
import { checkEditedFileDiagnostics } from "../tools/os/code/post-edit-check.js";
import { afterEdit } from "../tools/os/code/code-client.js";
import { matchesRevision, type EditSnapshot } from "../tools/os/code/edit-snapshot.js";
import { leanFileResult } from "../tools/os/files/lean-result.js";
import { PREVIOUS_FILE_SHA256 } from "../tools/os/files/edit-revision.js";
import { invalidateWorkspaceGraph, touchActiveCodeFile } from "../tools/os/code/memory-graph-store.js";
import { hostError } from "./error-taxonomy.js";
import type { AttachedImage } from "./image-result.js";
import { claimsFor, type WorkClaims } from "../coordination/claims.js";
import { benignExitNote } from "../tools/os/shell-exit.js";

/** Result post-processing of one OS tool call: bound the payload, attach checks, then enrich. */
export function withImage(result: Awaited<ReturnType<typeof formatted>>, image: AttachedImage) {
  if (!image.blocks.length && !image.note) return result;
  const structured = image.note ? { ...result.structuredContent, imageNote: image.note } : result.structuredContent;
  return { ...result, structuredContent: structured, content: [...result.content, ...image.blocks] };
}

export async function withClaims(name: string, result: unknown, claims?: WorkClaims) {
  if (name !== "os_git_status" || !claims || !result || typeof result !== "object" || !("root" in result)) return result;
  const active = claimsFor(await claims.list().catch(() => []), String(result.root));
  return { ...result, claims: active };
}

function withCode(result: Record<string, unknown>) {
  const own = result.error;
  if (own && typeof own === "object" && "code" in own) return result;
  return { ...result, error: { ...hostError("COMMAND_FAILED"), ...(typeof own === "string" ? { detail: own } : {}) } };
}

function hasToolFailure(result: Record<string, unknown>) {
  return result.ok === false || (typeof result.exitCode === "number" && result.exitCode !== 0);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : { value };
}

function mcpSummaryText(error: boolean, findingOnly: boolean): string {
  if (error) return "Command failed; inspect the structured result.";
  return findingOnly ? "Check ran and reported issues; inspect structured checks and fix them." : "OS result attached.";
}

/** Outcomes that look like failures but are not, with the note that tells the model what they mean. */
function benignNote(toolName: string, result: Record<string, unknown>, args?: Record<string, unknown>): string | undefined {
  if (isPytestSkippedOnly(toolName, result)) return PYTEST_SKIPPED_NOTE;
  return toolName === "os_shell_exec" && typeof args?.command === "string" ? benignExitNote(args.command, result) : undefined;
}

// An automatic check can narrow "." to one package. Keep that scope for relative edits on replay.
function checkDirectory(name: string, raw: Record<string, unknown>, root?: string, args?: Record<string, unknown>) {
  if (name !== "os_project_check" || !root || raw.ok !== true || typeof raw.cwd !== "string") return raw;
  const relative = path.relative(root, raw.cwd).replace(/\\/g, "/") || ".";
  if (relative === (args?.cwd ?? ".") || !isPathInside(raw.cwd, root)) return raw;
  return { ...raw, workspaceCwd: relative };
}

export async function formatted(toolName: string, value: unknown, workspaceRoot?: string, args?: Record<string, unknown>) {
  const raw = checkDirectory(toolName, asRecord(value), workspaceRoot, args);
  const note = benignNote(toolName, raw, args);
  const result = note === undefined ? raw : { ...raw, note };
  const checks = compactProjectChecks(toolName, result);
  const limit = resolveMcpResultLimit(toolName, args);
  const reserve = checks === undefined ? 0 : Buffer.byteLength(JSON.stringify({ checks })) + 1;
  const preserveChecks = reserve <= limit / 2;
  const findingOnly = isDiagnosticFindingOnly(toolName, result);
  const error = !findingOnly && note === undefined && hasToolFailure(result);
  const bounded = await boundMcpResult(result, workspaceRoot, preserveChecks ? limit - reserve : limit);
  const evidence = leanFileResult(toolName, checks !== undefined && preserveChecks && bounded !== result ? { ...bounded, checks } : bounded);
  return { isError: error, structuredContent: error ? withCode(evidence) : evidence, content: [{ type: "text" as const, text: mcpSummaryText(error, findingOnly) }] };
}

async function importerResults(executed: object, snapshot?: EditSnapshot) {
  const result = executed as Record<string, unknown>;
  const previousHash = (executed as Record<symbol, unknown>)[PREVIOUS_FILE_SHA256];
  if (!snapshot || previousHash !== snapshot.beforeSha256 || typeof result.sha256 !== "string") return [];
  return afterEdit(snapshot, result.sha256).catch(() => []);
}

async function attachPostEditDiagnostics(workspaceRoot: string | undefined, filePath: string, executed: unknown, mutated: boolean, unrestricted: boolean, snapshot?: EditSnapshot): Promise<unknown> {
  if (!mutated || typeof executed !== "object" || executed === null) return executed;
  const result = executed as Record<string, unknown>;
  const diags = await checkEditedFileDiagnostics(workspaceRoot, filePath, false, unrestricted).catch(() => undefined);
  const importers = await importerResults(executed, snapshot);
  const combined = [...(diags ?? []), ...importers].slice(0, 5);
  if (combined.length && typeof result.path === "string" && typeof result.sha256 === "string"
    && !await matchesRevision(result.path, result.sha256)) return executed;
  return combined.length ? { ...result, semanticDiagnostics: combined } : executed;
}

export async function syncCodeGraphAfterTool(toolName: string, args: Record<string, unknown>, executed: unknown, unrestricted: boolean, workspaceRoot?: string, snapshot?: EditSnapshot): Promise<unknown> {
  if (/^os_(?:project_check|git_rollback|shell_exec)$/.test(toolName)) {
    invalidateWorkspaceGraph(workspaceRoot);
    return executed;
  }
  if (typeof args.path !== "string" || !/^os_(?:file_(?:read|write|edit)|code_(?:outline|navigate)|repo_map)$/.test(toolName)) {
    return executed;
  }
  const failed = typeof executed === "object" && executed !== null && hasToolFailure(executed as Record<string, unknown>);
  const mutated = (toolName === "os_file_write" || toolName === "os_file_edit") && !failed;
  await touchActiveCodeFile(workspaceRoot, args.path, toolName === "os_repo_map").catch(() => undefined);
  return attachPostEditDiagnostics(workspaceRoot, args.path, executed, mutated, unrestricted, snapshot);
}
