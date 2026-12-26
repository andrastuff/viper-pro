import type { ApprovalView } from "viper-engine";
import { parseShell } from "./readonly-shell.js";
import { readOnlySegment, type ShellWord } from "./readonly-shell-args.js";

/**
 * "ask_risky" mode: which pending approvals are ordinary enough to accept without a tap. An allowlist, so anything
 * unknown still asks: delete, send, push, restart, any interpreter or script, network clients, external MCP tools.
 */
const ROUTINE_TOOLS = new Set(["os_git_status", "os_git_diff", "os_git_checkpoint", "os_git_worktree_create", "work_claims", "viper_usage"]);
// Files that run by themselves, hold credentials, or change how Viper and git behave.
const SENSITIVE_PATH = /(^|[\\/])(\.env[^\\/]*|\.git|\.ssh|\.viper|\.husky|skills|hooks|cron[^\\/]*|systemd|authorized_keys|package\.json)([\\/]|$)|\.(sh|service|timer)$/i;
const GIT_READS = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "add"]);
const GIT_UNSAFE = /^--(output|ext-diff|textconv|exec-path)/;
const MAX_COMMAND = 4_000;

function routineFile(name: string, args: Record<string, unknown>) {
  const path = args["path"];
  if (typeof path !== "string" || !path || path.split(/[\\/]/).includes("..") || SENSITIVE_PATH.test(path)) return false;
  // Replacing a whole existing file can lose work; targeted edits and new files are ordinary.
  return name === "os_file_edit" || args["overwrite"] !== true;
}

function routineGit(args: string[]) {
  let rest = args;
  while (rest[0] === "-C" && rest.length > 2) rest = rest.slice(2);
  const [verb, ...options] = rest;
  if (verb === "branch") return options.every(option => /^(-a|-r|-v|-vv|--list|--all|--show-current)$/.test(option));
  return verb !== undefined && GIT_READS.has(verb) && !options.some(option => GIT_UNSAFE.test(option));
}

function routineSegment(segment: ShellWord[]) {
  if (readOnlySegment(segment)) return true;
  const [command, ...words] = segment, args = words.map(word => word.text);
  if (command!.text === "git") return words.every(word => !word.leadingGlob) && routineGit(args);
  if (command!.text === "mkdir") return args.every(arg => !arg.startsWith("-") || arg === "-p");
  return command!.text === "sleep" && args.every(arg => /^\d{1,3}[smh]?$/.test(arg));
}

function routineShell(command: unknown, platform: NodeJS.Platform) {
  if (typeof command !== "string" || platform === "win32" || command.length > MAX_COMMAND) return false;
  const segments = parseShell(command.trim());
  return Boolean(segments?.length && segments.every(routineSegment));
}

export function routineApproval(approval: ApprovalView, platform: NodeJS.Platform = process.platform): boolean {
  const { serverId, connectionId, name } = approval.proposal.tool;
  // Only Viper's own OS server: an external MCP tool may carry any of these names.
  if (serverId !== "server-os" || !connectionId.startsWith("conn-os-")) return false;
  const args = approval.arguments as Record<string, unknown>;
  if (name === "os_shell_exec") return routineShell(args["command"], platform);
  if (name === "os_file_write" || name === "os_file_edit") return routineFile(name, args);
  return ROUTINE_TOOLS.has(name);
}
