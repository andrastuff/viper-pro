import type { ApprovalView } from "@/lib/viper/types";
import { remoteToolName } from "./http-mapping";

const HIGH_RISK_TOOLS = new Set([
  "skill_propose",
  "os_git_rollback",
  "os_process_kill",
  "os_docker_compose",
  "os_shell_exec",
  "python_execute",
  "sandbox_exec",
  "job_start",
  "skill_execute",
  "skill_dryrun",
  "workspace_member_set",
  "procedure_feedback",
  "procedure_review",
  "project_memory_save",
  "project_memory_forget",
  "email_send",
]);

const DESTRUCTIVE_ARG_PATTERN =
  /(?:^|[\s;|&"'`])(?:rm\s+(?:-[a-z]*[rf]|--(?:recursive|force)\b)|del\s+\/[a-z]*[fq]|rmdir\s+\/s|remove-item\b[^\n]*-(?:recurse|force)|mkfs\b|dd\s+if=|format\s+[a-z]:|shutdown\b|reboot\b|git\s+push\b[^\n]*--force|git\s+reset\b[^\n]*--hard|drop\s+(?:table|database)\b|truncate\s+(?:table\b)?)/i;

const ENCODED_OR_SCRIPT_PATTERN =
  /(?:^|[\s;|&"'`])(?:powershell(?:\.exe)?|pwsh(?:\.exe)?)\b[^\n]*\s-(?:e|en|enc|encodedcommand)\b|(?:^|[\s;|&"'`])(?:invoke-expression|iex)\b|frombase64string\s*\(|downloadstring\s*\(|\bbase64\s+(?:-d|--decode)\b|\bpython(?:\d+(?:\.\d+)?)?\s+-c\b|\bnode\s+(?:-e|--eval)\b|\bshutil\.rmtree\b|\bos\.(?:remove|unlink)\s*\(|\b(?:rm|rmdir|unlink)sync\s*\(/i;

function collectArgText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(collectArgText).join("\n");
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).map(collectArgText).join("\n");
  }
  return "";
}

function needsManualToolApproval(name: string): boolean {
  return HIGH_RISK_TOOLS.has(name) || name.startsWith("evolution_");
}

/**
 * Safety guard for "always_allow" mode: permanent script installation, external MCP writes,
 * encoded/inline script payloads, and destructive commands still require explicit user confirmation.
 */
export function requiresExplicitApproval(view: ApprovalView): boolean {
  const rawName = view.proposal.tool.name;
  if (view.proposal.tool.serverId.startsWith("hub-") || view.proposal.tool.connectionId.startsWith("hub-")) return true;
  if (/^ext[a-z0-9]+__/i.test(rawName)) return true;

  const toolName = remoteToolName(rawName);
  if (needsManualToolApproval(toolName)) return true;
  if (toolName === "workspace_tool") {
    const inner = view.arguments["tool"];
    if (typeof inner !== "string" || needsManualToolApproval(inner)) return true;
  }

  const argText = collectArgText(view.arguments);
  return DESTRUCTIVE_ARG_PATTERN.test(argText) || ENCODED_OR_SCRIPT_PATTERN.test(argText);
}
