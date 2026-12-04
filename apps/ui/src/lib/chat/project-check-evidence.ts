import { extractMessageFileChanges } from "./line-diff";
import type { ToolActivity } from "./types";

type CheckStatus = "passed" | "failed" | "skipped" | "incomplete";
type Check = { readonly name: string; readonly status: CheckStatus };

function checkStatus(check: Record<string, unknown>): CheckStatus {
  if (check.skipped === true || typeof check.skipped === "string") return "skipped";
  if (check.timedOut === true || check.cancelled === true || check.truncated === true) return "incomplete";
  if (check.ok === true) return "passed";
  return check.ok === false ? "failed" : "incomplete";
}

function readChecks(data: unknown): Check[] {
  if (data === null || typeof data !== "object" || !("checks" in data) || !Array.isArray(data.checks)) return [];
  return (data.checks as unknown[]).flatMap(item => {
    if (item === null || typeof item !== "object" || !("name" in item) || typeof item.name !== "string") return [];
    return [{ name: item.name, status: checkStatus(item as Record<string, unknown>) }];
  });
}

export function projectCheckEvidence(tools: readonly ToolActivity[]) {
  const completed = tools.findLastIndex(tool => tool.projectCheck && tool.status !== "running");
  const tool = tools[completed];
  if (!tool) return null;
  const laterEdits = tools.slice(completed + 1).filter(item => item.status === "succeeded");
  const checks = readChecks(tool.resultData);
  return {
    checks,
    stale: extractMessageFileChanges(laterEdits).length > 0,
  };
}
