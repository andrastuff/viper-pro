import type { AppConfig } from "../config/env.js";
import { NATIVE_EXECUTION_TOOLS } from "../sandbox/policy.js";
import { workspaceReadOnly } from "../workspace/mcp.js";
const REVIEW = new Set(["workspace_member_set", "procedure_feedback", "procedure_review", "skill_propose", "project_memory_save", "project_memory_forget"]);
const EXECUTION = new Set(["python_execute", "job_start", "sandbox_exec", "skill_execute", "skill_dryrun"]);
export function decideProTool(config: AppConfig, readOnly: ReadonlySet<string>, name: string, inner?: unknown, rendered = false) {
  const privileged = privilegedPolicy(config, readOnly, name, rendered); if (privileged) return privileged;
  if (name === "workspace_tool") return wrappedPolicy(config, inner);
  if (name === "procedure_propose" || name === "progress_update" || name === "work_claim") return "execute"; // notice boards, not actions
  if (autoPrepare(config, name)) return "execute";
  return ordinaryPolicy(config.safeMode, readOnly.has(name));
}
function privilegedPolicy(config: AppConfig, readOnly: ReadonlySet<string>, name: string, rendered: boolean) {
  if (name === "skill_dryrun" && config.requireDocker) return "reject";
  if (rendered) return config.requireDocker ? "reject" : "requires_approval";
  if (NATIVE_EXECUTION_TOOLS.has(name)) return config.requireDocker ? "reject" : "requires_approval";
  if (alwaysReview(name)) return "requires_approval";
  if (name.startsWith("evolution_")) return readOnly.has(name) ? "execute" : "requires_approval";
  return undefined;
}
export function requestsRendering(args: Record<string, unknown> | undefined) {
  if (args?.['renderJs'] === true) return true;
  const input = args?.['input'];
  return input !== null && typeof input === "object" && 'renderJs' in input && input.renderJs === true;
}
function alwaysReview(name: string) { return REVIEW.has(name) || EXECUTION.has(name); }
function ordinaryPolicy(safe: boolean, read: boolean) { return !safe || read ? "execute" : "requires_approval"; }
function autoPrepare(config: AppConfig, name: string) { return name === "python_environment_prepare" && config.workspacePython.installPolicy === "auto"; }
function wrappedPolicy(config: AppConfig, inner: unknown) {
  if (inner === "progress_update") return "execute";
  return alwaysReview(String(inner)) ? "requires_approval" : ordinaryPolicy(config.safeMode, workspaceReadOnly(String(inner)));
}
