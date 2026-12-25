/** Set by the engine for this server only (forwardRunId); absent for external MCP clients. */
export function callingRun(meta: Record<string, unknown> | undefined): string | undefined {
  const runId = meta?.["viper/runId"];
  return typeof runId === "string" && runId.length <= 200 ? runId : undefined;
}
