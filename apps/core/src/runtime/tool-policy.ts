import type { AppConfig } from "../config/env.js";
import { NATIVE_EXECUTION_TOOLS } from "../sandbox/policy.js";
import { GOOGLE_WRITE_TOOLS } from "../integrations/google/tools.js";
import { workspaceReadOnly, workspaceTarget } from "../workspace/mcp.js";
/** Decide who may command the bot or whether it runs: reviewed even when VIPER_SAFE_MODE is off. */
const TELEGRAM_ADMIN_TOOLS = ["telegram_channel_setup", "telegram_channel_allow_user", "telegram_channel_remove_user", "telegram_channel_pause", "telegram_channel_disconnect"] as const;
const REVIEW = new Set(["workspace_member_set", "procedure_feedback", "procedure_review", "skill_propose", "project_memory_save", "project_memory_forget", "email_send", "self_restart", ...TELEGRAM_ADMIN_TOOLS, ...GOOGLE_WRITE_TOOLS]);
const EXECUTION = new Set(["python_execute", "job_start", "sandbox_exec", "skill_execute", "skill_dryrun"]);
/**
 * Notice boards, not actions (procedure_propose, progress_update, work_claim), and follow-ups: a follow-up only queues an
 * ordinary run in the caller's own conversation, and that run obeys every normal policy and approval.
 */
const FREE_TOOLS: ReadonlySet<string> = new Set(["procedure_propose", "progress_update", "work_claim", "schedule_followup", "schedule_list", "schedule_cancel"]);
export function decideProTool(config: AppConfig, readOnly: ReadonlySet<string>, name: string, inner?: unknown, rendered = false) {
  const privileged = privilegedPolicy(config, readOnly, name, rendered); if (privileged) return privileged;
  if (name === "workspace_tool") return wrappedPolicy(config, inner);
  if (FREE_TOOLS.has(name)) return "execute";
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
  if (typeof inner !== "string" || !workspaceTarget(inner)) return "reject";
  if (NATIVE_EXECUTION_TOOLS.has(inner)) return config.requireDocker ? "reject" : "requires_approval";
  if (inner === "progress_update") return "execute";
  return alwaysReview(inner) ? "requires_approval" : ordinaryPolicy(config.safeMode, workspaceReadOnly(inner));
}

const AUTO_CHECKS = new Set(["typecheck", "test", "pytest", "vitest", "lint"]);

/**
 * VIPER_AUTO_APPROVE_CHECKS=on (off by default): os_project_check runs without an approval when it only uses the
 * built-in checks. Tests still execute project code, which is why this is the owner's explicit choice; arbitrary npm
 * scripts ("script") always ask, and an operator that requires Docker keeps rejecting native execution.
 */
export function autoApprovedCheck(config: Pick<AppConfig, "requireDocker">, name: string, args: Record<string, unknown> | undefined,
  env: NodeJS.ProcessEnv = process.env): boolean {
  if (name !== "os_project_check" || config.requireDocker || env.VIPER_AUTO_APPROVE_CHECKS?.trim().toLowerCase() !== "on") return false;
  const checks = Array.isArray(args?.["checks"]) ? args["checks"] : ["typecheck"];
  return checks.length > 0 && checks.every(check => typeof check === "string" && AUTO_CHECKS.has(check));
}
