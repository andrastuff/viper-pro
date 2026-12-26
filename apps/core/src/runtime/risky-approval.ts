import type { ApprovalView } from "viper-engine";

/**
 * "ask_risky" mode: a brake, not a security boundary. Everything is accepted automatically except what is recognised as
 * deleting, sending, pushing, restarting, stopping processes or touching another machine. Text matching cannot see
 * inside scripts or obfuscated commands. A false alarm only costs one tap, so the patterns lean towards asking.
 */
const RISKY_TOOLS = new Set([
  "self_restart", "email_send", "skill_patch", "skill_propose", "os_mcp_reload", "project_memory_forget", "workspace_member_set", "skill_execute", "job_cancel",
  "os_git_rollback", "os_git_worktree_remove", "os_git_worktree_rollback", "os_git_worktree_merge",
  "os_docker_exec", "os_docker_compose", "computer_use", "browser_action", "browser_login",
  "schedule_create", "schedule_update", "schedule_delete", "schedule_cancel",
]);
// Files that run by themselves, hold credentials, or change how Viper and git behave.
const SENSITIVE_PATH = /(^|[\\/])(\.env[^\\/]*|\.git|\.ssh|\.viper|\.husky|cron\.d|systemd|authorized_keys)([\\/]|$)|^\/(etc\/(?!viper\/(src|engine|data))|usr|boot)|\.(service|timer)$/i;

const RISKY_TEXT: readonly RegExp[] = [
  // delete or destroy
  /(^|[^\w.-])(rm|rmdir|unlink|shred|dd|mkfs(\.\w+)?|wipefs|truncate|userdel|groupdel)(?![\w.-])/,
  /(^|\s)-(delete|-delete|-remove[\w-]*)\b/,
  /\b(rmtree|rmSync|rmdirSync|unlinkSync|os\.remove|os\.unlink|os\.rmdir|fs\.rm|removedirs)\b|\.(unlink|rmdir)\(/,
  /\b(drop\s+(table|database|schema|index|view|user|column)|truncate\s+table|delete\s+from|flushall|flushdb)\b/i,
  // publish, send or rewrite history
  /\bgit\b[^\n;|&]*\s(push|clean|reset|restore|rebase|filter-branch|switch\s+(-f|--force|--discard-changes)|worktree\s+remove|checkout\s+(-f\b|[^\n;|&]*--\s|\.))|\bgit\b[^\n;|&]*\s(branch\s+(-D|-d|--delete)|stash\s+(drop|clear)|tag\s+-d)/,
  /\b(sendmail|mailx|mutt|smtplib|sendMessage|sendDocument|npm\s+publish|twine\s+upload|gh\s+(pr|release|repo)\s+(create|merge|delete))\b/,
  /\bcurl\b[^\n;|]*\s(-[a-zA-Z]*[dFT]|-[a-zA-Z]*X\s*(POST|PUT|PATCH|DELETE)|--request[\s=]+(POST|PUT|PATCH|DELETE)|--data[\w-]*|--json|--form|--upload-file)/,
  /\b(requests|httpx|axios|session|client)\.(post|put|patch|delete)\(|method\s*[:=]\s*["'](POST|PUT|PATCH|DELETE)/i,
  /\b(publish|deploy|wrangler|vercel)\b|\bgh\s+(pr|issue|workflow)\s+(comment|create|run|close)|\baws\s+s3\s+(cp|mv|rm|sync)\b/,
  /\b(migrate:(fresh|reset)|db:wipe|dropdb|deleteMany|dropDatabase|terminate-instances|helm\s+uninstall)\b|\bredis-cli\b[^\n;|]*\s(del|unlink)\b/i,
  /\btruncate\s+\w+/i,
  /\bfs\.promises\.rm\b|\b(os|process)\.kill\(/,
  /\b(fuser\s+-\w*k|nginx\s+-s|apachectl|npm\s+restart)\b|\/etc\/init\.d\/|\bkubectl\b[^\n;|]*\b(rollout|scale|drain)\b/,
  // shell writes into sensitive files
  /(>|\btee\b|\bsed\s+-i\b)[^\n;|&]*(\.env\b|\.ssh\/|\.git\/|authorized_keys|(?<![\w.-])\/etc\/(?!viper\/))/,
  /(^|[;&|(]\s*|\bsudo\s+)(mail|passwd)\s/,
  // services, processes, machine
  /\b(systemctl|service|supervisorctl|pm2)\b[^\n;|&]*\b(restart|stop|start|reload|disable|enable|mask|delete|kill|daemon-reload)\b/,
  /(^|[^\w.-])(kill|pkill|killall|reboot|shutdown|poweroff|halt|crontab|iptables|nft|ufw|useradd|usermod)(?![\w.-])/,
  /\bdocker\b[^\n;|&]*(?<![\w-])(rm|rmi|stop|kill|down|restart|prune|push|up|exec)\b|\b(kubectl|terraform)\b[^\n;|&]*\b(delete|apply|destroy)\b/,
  /\b(apt|apt-get|yum|dnf)\b[^\n;|&]*\b(remove|purge|autoremove|upgrade|install)\b|\b(chmod|chown)\s+(-\w*R|--recursive)/,
  // another machine
  /(^|[^\w.\/-])(ssh|scp|sftp|rsync|paramiko)(?![\w.\/-])/,
];

/** Quotes and backslashes are dropped as a second view, so `r\m` or `"git" push` are still seen. */
function riskyText(text: unknown) {
  if (typeof text !== "string") return false;
  // A commit message is prose, not a command.
  if (text.length > 20_000) return true;
  const body = text.replace(/(\s-\w*m\s+)("[^"$`]*"|'[^']*')/g, "$1MSG");
  const plain = body.replace(/\\\n/g, " ").replace(/["'\\]/g, "").replace(/[[,\]]/g, " ");
  return RISKY_TEXT.some(pattern => pattern.test(body) || pattern.test(plain));
}

/** The generic wrapper carries the real tool name and its arguments one level down. */
function unwrap(name: string, args: Record<string, unknown>) {
  if (name !== "workspace_tool") return { tool: name, args };
  return { tool: String(args["tool"]), args: (args["input"] ?? {}) as Record<string, unknown> };
}

function riskyTool(tool: string) {
  return RISKY_TOOLS.has(tool) || tool.startsWith("evolution_") || (tool.startsWith("telegram_") && !tool.endsWith("_status"));
}

export function riskyApproval(approval: ApprovalView): boolean {
  const { serverId, connectionId, name } = approval.proposal.tool;
  // External MCP tools act on other services and their names say nothing reliable.
  if (serverId !== "server-os" || !connectionId.startsWith("conn-os-")) return true;
  const { tool, args } = unwrap(name, approval.arguments as Record<string, unknown>);
  if (riskyTool(tool)) return true;
  if (tool === "os_file_write" || tool === "os_file_edit") {
    return typeof args["path"] !== "string" || SENSITIVE_PATH.test(args["path"]);
  }
  return ["command", "code", "args"].some(key => riskyText(Array.isArray(args[key]) ? (args[key] as unknown[]).join(" ") : args[key]));
}
