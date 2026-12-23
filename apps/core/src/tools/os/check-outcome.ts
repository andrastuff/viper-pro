function checkRanCleanly(check: Record<string, unknown>): boolean {
  return (
    check.ok === false
    && typeof check.exitCode === "number"
    && check.exitCode !== 0
    && !checkWasInterrupted(check)
  );
}

function checkWasInterrupted(check: Record<string, unknown>): boolean {
  return (
    typeof check.skipped === "string"
    || check.timedOut === true
    || check.cancelled === true
    || check.truncated === true
  );
}

function checkListForTool(toolName: string, result: Record<string, unknown>): Record<string, unknown>[] {
  const nested = result.checks;
  const raw = toolName === "os_project_check"
    ? nested
    : (typeof nested === "object" && nested !== null ? (nested as Record<string, unknown>).checks : undefined);
  return Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
}

/** Keep check outcomes available in chat when the full diagnostic output must be archived. */
export function compactProjectChecks(toolName: string, result: Record<string, unknown>) {
  if (toolName !== "os_project_check" || !Array.isArray(result.checks)) return undefined;
  return (result.checks as Record<string, unknown>[]).map(check => ({
    name: typeof check.name === "string" ? check.name.slice(0, 80) : "check",
    ok: check.ok === true,
    ...(typeof check.skipped === "string" ? { skipped: true } : {}),
    timedOut: check.timedOut === true, cancelled: check.cancelled === true, truncated: check.truncated === true,
  }));
}

export const PYTEST_MISSING = "pytest is not installed in python environment";
export const PYTEST_SKIPPED_NOTE = "pytest was skipped because it is not installed: no test ran, so nothing is verified by it. For a one-off script, running it and checking its output is enough; for a project with tests, install pytest with python_environment_prepare and pass pythonProject.";

/** pytest is absent and every other check passed: a skipped check, not a failed command. `ok` stays false, it proves nothing. */
export function isPytestSkippedOnly(toolName: string, result: Record<string, unknown>): boolean {
  if (toolName !== "os_project_check" || result.ok !== false) return false;
  const open = checkListForTool(toolName, result).filter(check => check.ok !== true);
  return open.length > 0 && open.every(check => check.skipped === PYTEST_MISSING);
}

/**
 * Distinguishes structured verification findings (check ran cleanly and reported code errors)
 * from genuine tool or environment execution failures so final-answer outcome accounting stays accurate.
 */
export function isDiagnosticFindingOnly(toolName: string, result: Record<string, unknown>): boolean {
  if (result.ok !== false) return false;
  if (toolName !== "os_project_check" && toolName !== "os_git_worktree_verify") return false;
  const checks = checkListForTool(toolName, result);
  if (checks.some(checkWasInterrupted)) return false;
  if (checks.some(checkRanCleanly)) return true;
  return toolName === "os_git_worktree_verify" && Array.isArray(result.syntaxIssues) && result.syntaxIssues.length > 0;
}
