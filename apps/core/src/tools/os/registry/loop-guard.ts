import { createHash } from "node:crypto";

const WINDOW_SIZE = 10;
const MAX_CONSECUTIVE = 2;
const MAX_IN_WINDOW = 3;

const MUTATING_TOOLS = new Set([
  "os_file_write",
  "os_file_edit",
  "os_git_checkpoint",
  "os_git_rollback",
  "os_git_worktree_create",
  "os_git_worktree_remove",
]);

const EXEMPT_TOOLS = new Set([
  "job_status",
  "job_list",
  "browser_session_list",
  "sandbox_info",
  "os_git_status",
]);

const recentByScope = new Map<string, string[]>();

function normalizeValue(value: unknown): unknown {
  if (typeof value === "string") return value.trim().replace(/\s+/g, " ");
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = normalizeValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

function fingerprint(name: string, args: Record<string, unknown>): string {
  const payload = JSON.stringify({ name, args: normalizeValue(args) });
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

/**
 * Blocks repeated identical read/shell tool calls within a short window when no file edits occurred in between.
 * Mutating tools clear the window so legitimate edit -> re-test loops are never blocked.
 */
export function checkToolLoop(scopeKey: string, name: string, args: Record<string, unknown>): void {
  if (MUTATING_TOOLS.has(name)) {
    recentByScope.delete(scopeKey);
    return;
  }
  if (EXEMPT_TOOLS.has(name)) return;

  const key = fingerprint(name, args);
  const history = recentByScope.get(scopeKey) ?? [];
  let consecutive = 0;
  for (let i = history.length - 1; i >= 0 && history[i] === key; i--) consecutive++;
  const occurrences = history.filter(item => item === key).length;

  if (consecutive >= MAX_CONSECUTIVE || occurrences >= MAX_IN_WINDOW) {
    throw new Error(
      `Duplicate tool call blocked: '${name}' was already called with identical arguments without any intervening file edits. Use the previous result or change your parameters/approach.`,
    );
  }

  const next = [...history.slice(-(WINDOW_SIZE - 1)), key];
  recentByScope.set(scopeKey, next);
}

/** Clears loop-guard history (intended for isolated unit tests). */
export function resetToolLoopGuard(scopeKey?: string): void {
  if (scopeKey === undefined) recentByScope.clear();
  else recentByScope.delete(scopeKey);
}
