import { errorDetail } from "../tools/os/tool-error.js";
type Failure = { code: string; message: string; nextAction: string; retryable: boolean };
/** Actionable, bounded diagnostics without echoing raw parameters, credentials or arbitrary exceptions. */
export function toolFailure(error: unknown) {
  const text = error instanceof Error ? error.message : "";
  const failure = classify(text); const detail = errorDetail(error);
  return { isError: true, structuredContent: { status: "error", error: detail ? { ...failure, detail } : failure },
    content: [{ type: "text" as const, text: `${failure.code}: ${failure.message} ${failure.nextAction}${detail ? " Detail: " + detail : ""}` }] };
}
function classify(text: string): Failure {
  const rules: readonly [RegExp, Failure][] = [
    [/workspace access denied|operator.*(permission required|access denied)|scoped workspace credential|required.*containers/i, { code: "ACCESS_DENIED", message: "This identity or workspace does not have the required permission or isolation.", nextAction: "Use an authorized workspace or ask the operator; do not change identity or bypass policy.", retryable: false }],
    [/Python kernel is busy/i, { code: "KERNEL_BUSY", message: "The Python kernel is still executing a previous request.", nextAction: "Wait, or omit kernelId to run in a new kernel.", retryable: true }],
    [/Python kernel.*(not found|exited|closed)|Python kernel not found/i, { code: "KERNEL_UNAVAILABLE", message: "The kernel no longer exists; its variables are lost. This does not mean the environment changed.", nextAction: "Retry WITHOUT kernelId using the same revision; re-import and reload state from workspace files.", retryable: true }],
    [/Python kernel limit reached/i, { code: "KERNEL_LIMIT_REACHED", message: "All Python kernel slots are busy (idle kernels are evicted automatically).", nextAction: "Wait for a busy kernel to finish, or use job_start for long work. The code itself was not the cause.", retryable: true }],
    [/Job limit reached/i, { code: "JOB_LIMIT_REACHED", message: "The maximum number of concurrent background jobs is running.", nextAction: "Wait with job_status waitMs or stop one with job_cancel; the work itself was not the cause.", retryable: true }],
    [/Unknown job/i, { code: "JOB_NOT_FOUND", message: "No background job with that ID exists (it may have been pruned).", nextAction: "Use job_list to find valid job IDs.", retryable: false }],
    [/Environment revision changed|Environment manifest changed|Python runtime changed/i, { code: "ENVIRONMENT_CHANGED", message: "The Python environment revision is no longer current.", nextAction: "Call python_environment_info for the current revision and retry with it (without a stale kernelId).", retryable: false }],
    [/outside.*workspace|workspace.*(outside|boundary)/i, { code: "WORKSPACE_DENIED", message: "Path is outside the configured workspace.", nextAction: "Choose an allowed workspace path.", retryable: false }],
    [/Skill changed/i, { code: "SKILL_REVISION_CHANGED", message: "The approved skill package has changed.", nextAction: "Read its current revision and obtain fresh approval.", retryable: false }],
    [/File changed|unique matching|unique.*target/i, { code: "FILE_CONFLICT", message: "File revision or edit target no longer matches.", nextAction: "Read current content and propose a precise edit.", retryable: true }],
    [/schema|Invalid|parameters/i, { code: "INVALID_ARGUMENTS", message: "Arguments do not match this capability.", nextAction: "Inspect its schema and correct the arguments.", retryable: true }],
    [/Docker sandbox requested/i, { code: "SANDBOX_UNAVAILABLE",
      message: "This workspace requires container isolation (VIPER_SANDBOX_MODE=docker-required, or docker-preferred while Docker runs) and Docker is not available, so execution was refused. Read-only diagnostics (os_info, os_system_stats) still work.",
      nextAction: "Call viper_status for the exact policy. Tell the user: start Docker Desktop, or an admin sets VIPER_SANDBOX_MODE=docker-preferred in viper-pro/.env for native execution confined to the workspace folder with approval. Never bypass it yourself.", retryable: false }],
    [/exceed|too (large|many)|limit|timed out/i, { code: "RESOURCE_LIMIT", message: "The operation exceeded its bounded resources.", nextAction: "Narrow the operation or simplify the query before retrying.", retryable: true }],
  ];
  return rules.find(([pattern]) => pattern.test(text))?.[1] ?? { code: "EXECUTION_FAILED", message: "No successful result is confirmed.",
    nextAction: "Inspect capability requirements and previous evidence before trying a different approach.", retryable: false };
}
