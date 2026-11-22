import { ApiFailure } from "viper-engine";
import { toolFailure } from "../server/tool-errors.js";
export function procedureFailure(error: unknown) {
  if (!(error instanceof ApiFailure)) return toolFailure(error);
  return { isError: true, structuredContent: { error: { code: error.code, recovery: error.recovery ?? {}, retryable: false,
    fix: "Inspect current outcome/proposal revision and owned user evidence. Do not invent confirmation or retry with a different identity." } },
    content: [{ type: "text" as const, text: `Procedure operation rejected (${error.code}); inspect revision and evidence requirements.` }] };
}
