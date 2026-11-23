import { errorDetail } from "../tools/os/tool-error.js";
import { classifyError } from "./error-taxonomy.js";

/** Actionable, bounded diagnostics without echoing raw parameters, credentials or arbitrary exceptions. */
export function toolFailure(error: unknown, workspaceRoot?: string) {
  const text = error instanceof Error ? [error.message, (error as NodeJS.ErrnoException).code].filter(Boolean).join(" ") : "";
  const failure = classifyError(text); const detail = errorDetail(error, workspaceRoot);
  return { isError: true, structuredContent: { status: "error", error: detail ? { ...failure, detail } : failure },
    content: [{ type: "text" as const, text: `${failure.code}: ${failure.message} Fix: ${failure.fix}${detail ? " Detail: " + detail : ""}` }] };
}
