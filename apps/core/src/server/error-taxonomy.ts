/**
 * Host error taxonomy (PLAN 12.5). Every host tool failure carries a stable `code`, a plain `message`, a concrete `fix`
 * and `retryable`. Codes are API: the agent, the UI and evals match on them, so never rename one; add a new code instead.
 */
export interface HostError { readonly code: string; readonly message: string; readonly fix: string; readonly retryable: boolean }

const SANDBOX_FIX = "Call viper_status for the exact policy. Tell the user: start Docker Desktop, or an admin sets VIPER_SANDBOX_MODE=docker-preferred in viper-pro/.env for native execution. Never bypass it yourself.";

export const ERROR_CODES = {
  ACCESS_DENIED: { message: "This identity or workspace does not have the required permission or isolation.", fix: "Use an authorized workspace, or call viper_status and ask the user/owner; do not change identity or bypass policy.", retryable: false },
  KERNEL_BUSY: { message: "The Python kernel is still executing a previous request.", fix: "Wait, or omit kernelId to run in a new kernel.", retryable: true },
  KERNEL_UNAVAILABLE: { message: "The kernel no longer exists; its variables are lost. This does not mean the environment changed.", fix: "Retry WITHOUT kernelId using the same revision; re-import and reload state from workspace files.", retryable: true },
  KERNEL_LIMIT_REACHED: { message: "All Python kernel slots are busy (idle kernels are evicted automatically).", fix: "Wait for a busy kernel to finish, or use job_start for long work. The code itself was not the cause.", retryable: true },
  JOB_LIMIT_REACHED: { message: "The maximum number of concurrent background jobs is running.", fix: "Wait with job_status waitMs or stop one with job_cancel; the work itself was not the cause.", retryable: true },
  JOB_NOT_FOUND: { message: "No background job with that ID exists (it may have been pruned).", fix: "Use job_list to find valid job IDs.", retryable: false },
  ENVIRONMENT_CHANGED: { message: "The Python environment revision is no longer current.", fix: "Call python_environment_info for the current revision and retry with it (without a stale kernelId).", retryable: false },
  WORKSPACE_DENIED: { message: "Path is outside the workspace this identity may use.", fix: "Use a path inside the workspace root shown by viper_status, or ask the owner for wider access.", retryable: false },
  SKILL_REVISION_CHANGED: { message: "The approved skill package has changed.", fix: "Read its current revision and obtain fresh approval.", retryable: false },
  FILE_CONFLICT: { message: "File revision or edit target no longer matches.", fix: "Read the current content again and propose a precise edit against it.", retryable: true },
  INVALID_ARGUMENTS: { message: "Arguments do not match this capability.", fix: "Inspect the tool schema and correct the named field.", retryable: true },
  SANDBOX_UNAVAILABLE: { message: "Container isolation is required here and Docker is not available, so execution was refused. Read-only diagnostics still work.", fix: SANDBOX_FIX, retryable: false },
  RESOURCE_LIMIT: { message: "The operation exceeded its bounded resources (size, count or time).", fix: "Narrow the operation (fewer paths, smaller range, simpler query) or run it as a background job.", retryable: true },
  COMMAND_FAILED: { message: "The command ran and exited with a non-zero code.", fix: "Read stderr/stdout in this result, fix the cause, then re-run; do not repeat the same command unchanged.", retryable: true },
  PYTHON_ERROR: { message: "The Python code raised an error.", fix: "Read the traceback in this result, correct the code, and retry in the same kernel.", retryable: true },
  SKILL_FAILED: { message: "The skill did not complete.", fix: "Read the skill schema, revision and runtime requirements before retrying.", retryable: false },
  EXECUTION_FAILED: { message: "No successful result is confirmed.", fix: "Inspect capability requirements and previous evidence before trying a different approach.", retryable: false },
} as const satisfies Record<string, Omit<HostError, "code">>;

export type ErrorCode = keyof typeof ERROR_CODES;

/** Message patterns from host exceptions; the first match wins, so specific rules come before generic ones. */
export const ERROR_RULES: readonly (readonly [RegExp, ErrorCode])[] = [
  [/workspace access denied|operator.*(permission required|access denied)|scoped workspace credential|required.*containers/i, "ACCESS_DENIED"],
  [/Python kernel is busy/i, "KERNEL_BUSY"],
  [/Python kernel.*(not found|exited|closed)/i, "KERNEL_UNAVAILABLE"],
  [/Python kernel limit reached/i, "KERNEL_LIMIT_REACHED"],
  [/Job limit reached/i, "JOB_LIMIT_REACHED"],
  [/Unknown job/i, "JOB_NOT_FOUND"],
  [/Environment revision changed|Environment manifest changed|Python runtime changed/i, "ENVIRONMENT_CHANGED"],
  [/outside.*workspace|workspace.*(outside|boundary)/i, "WORKSPACE_DENIED"],
  [/Skill changed/i, "SKILL_REVISION_CHANGED"],
  [/File changed|unique matching|unique.*target/i, "FILE_CONFLICT"],
  [/schema|Invalid|parameters/i, "INVALID_ARGUMENTS"],
  [/Docker sandbox requested/i, "SANDBOX_UNAVAILABLE"],
  [/exceed|too (large|many)|limit|timed out/i, "RESOURCE_LIMIT"],
];

export function hostError(code: ErrorCode): HostError { return { code, ...ERROR_CODES[code] }; }

export function classifyError(text: string): HostError {
  return hostError(ERROR_RULES.find(([pattern]) => pattern.test(text))?.[1] ?? "EXECUTION_FAILED");
}
