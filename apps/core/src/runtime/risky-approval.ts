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

const RISKY_TEXT: readonly (readonly [string, RegExp])[] = [
  // delete or destroy
  ["hapus", /(^|[^\w.-])(rm|rmdir|unlink|shred|dd|mkfs(\.\w+)?|wipefs|truncate|userdel|groupdel)(?![\w.-])/],
  ["hapus", /(^|\s)-(delete|-delete|-remove[\w-]*)\b/],
  ["hapus", /\b(rmtree|rmSync|rmdirSync|unlinkSync|os\.remove|os\.unlink|os\.rmdir|fs\.rm|removedirs)\b|\.(unlink|rmdir)\(/],
  ["hapus", /\b(drop\s+(table|database|schema|index|view|user|column)|truncate\s+table|delete\s+from|flushall|flushdb)\b/i],
  // publish, send or rewrite history
  ["git push / ubah riwayat", /\bgit\b[^\n;|&]*\s(push|clean|reset|restore|rebase|filter-branch|switch\s+(-f|--force|--discard-changes)|worktree\s+remove|checkout\s+(-f\b|\.))|\bcheckout\s[^\n;|&]*\s--\s|\bgit\b[^\n;|&]*\s(branch\s+(-D|-d|--delete)|stash\s+(drop|clear)|tag\s+-d)/],
  ["kirim / publikasi", /\b(sendmail|mailx|mutt|smtplib|sendMessage|sendDocument|npm\s+publish|twine\s+upload|gh\s+(pr|release|repo)\s+(create|merge|delete))\b/],
  ["kirim / publikasi", /\bcurl\b[^\n;|]*\s(-[a-zA-Z]*[dFT]|-[a-zA-Z]*X\s*(POST|PUT|PATCH|DELETE)|--request[\s=]+(POST|PUT|PATCH|DELETE)|--data[\w-]*|--json|--form|--upload-file)/],
  ["kirim / publikasi", /\b(requests|httpx|axios|session|client)\.(post|put|patch|delete)\(|method\s*[:=]\s*["'](POST|PUT|PATCH|DELETE)/i],
  ["kirim / publikasi", /\b(publish|deploy|wrangler|vercel)\b|\bgh\s+(pr|issue|workflow)\s+(comment|create|run|close)|\baws\s+s3\s+(cp|mv|rm|sync)\b/],
  ["hapus data", /\b(migrate:(fresh|reset)|db:wipe|dropdb|deleteMany|dropDatabase|terminate-instances|helm\s+uninstall)\b|\bredis-cli\b[^\n;|]*\s(del|unlink)\b/i],
  ["hapus data", /\btruncate\s+\w+/i],
  ["hapus / matikan proses", /\bfs\.promises\.rm\b|\b(os|process)\.kill\(/],
  ["restart / stop layanan", /\b(fuser\s+-\w*k|nginx\s+-s|apachectl|npm\s+restart)\b|\/etc\/init\.d\/|\bkubectl\b[^\n;|]*\b(rollout|scale|drain)\b/],
  // shell writes into sensitive files
  ["ubah file sensitif", /(>|\btee\b|\bsed\s+-i\b)[^\n;|&]*(\.env\b|\.ssh\/|\.git\/|authorized_keys|(?<![\w.-])\/etc\/(?!viper\/))/],
  ["kirim email / ubah sandi", /(^|[;&|(]\s*|\bsudo\s+)(mail|passwd)\s/],
  // services, processes, machine
  ["restart / ubah sistem", /\b(systemctl|service|supervisorctl|pm2)\b[^\n;|&]*\b(restart|stop|start|reload|disable|enable|mask|delete|kill|daemon-reload)\b/],
  ["matikan proses / ubah sistem", /(^|[^\w.-])(kill|pkill|killall|reboot|shutdown|poweroff|halt|crontab|iptables|nft|ufw|useradd|usermod)(?![\w.-])/],
  ["restart / ubah sistem", /\bdocker\b[^\n;|&]*(?<![\w-])(rm|rmi|stop|kill|down|restart|prune|push|up|exec)\b|\b(kubectl|terraform)\b[^\n;|&]*\b(delete|apply|destroy)\b/],
  ["restart / ubah sistem", /\b(apt|apt-get|yum|dnf)\b[^\n;|&]*\b(remove|purge|autoremove|upgrade|install)\b|\b(chmod|chown)\s+(-\w*R|--recursive)/],
  // code that arrives through a pipe or the network cannot be read here
  ["jalankan skrip yang tidak terlihat", /\|\s*(sudo\s+(-\w+\s+)*)?([\w./]*\/)?(ba|z|da|k)?sh(?=\s*($|[\n;|&)])|\s+-)/m],
  ["jalankan skrip yang tidak terlihat", /\b(curl|wget)\b[^\n;]*\|\s*(sudo\s+)?(python3?|node|perl|ruby|php)(?=\s*($|[\n;|&)])|\s+-\s*($|[\n;|&)]))|(\b(ba|z|da|k)?sh|\beval|\bsource|\s\.)\s[^\n;|&]*[$<]\(\s*(curl|wget)\b/m],
  // emptying a file, resetting a database, sending with wget
  ["kosongkan file", /(^|&&|[;|(])[ \t]*(:|true)?[ \t]*>[ \t]*(?!\/dev\/)[^\s;|&<>()=]+[ \t]*($|[;|&)])|\b(cp|mv)\b[^\n;|&]*\s\/dev\/null(?![\w/])|\bcat\s+\/dev\/null\s*>/m],
  ["hapus data", /\b(db|migrate|database|schema):(reset|drop|fresh|wipe|refresh|rollback)\b|\bprisma\b[^\n;|&]*\s(reset|--force-reset|--accept-data-loss)\b/i],
  ["kirim / publikasi", /\bwget\b[^\n;|]*\s--(post-data|post-file|body-data|body-file|method[=\s]+(POST|PUT|PATCH|DELETE))\b/i],
  // another machine
  ["akses mesin lain", /(^|[^\w.\/-])(ssh|scp|sftp|rsync|paramiko)(?![\w.\/-])/],
];


// Longer text always asks: the patterns are quadratic on repeated words and run inside the server.
const TEXT_MAX = 10_000;
const GIT_MESSAGE = /(\bgit\s(?:[^\n;|&"']|"[^"$`]*"|'[^']*')*?\s-\w*m\s+)("[^"$`]*"|'[^']*')/g;
// A whole pipeline of commands that only read, print or filter. Its output must end on the screen: redirects, substitutions
// and pipes into anything else (`grep 'DROP TABLE' a.sql | mysql`) never match, so those still ask.
const ARGS = `(?:[^\\n;|&<>()$\`"'\\\\]|"[^"$\`\\\\\\n;&]*"|'[^'\\n;&]*')*`;
const READ_ONLY = new RegExp(`((?:^|[\\n;&])[ \\t]*(?:cat|grep|egrep|fgrep|head|tail|ls|wc|stat|diff|echo|printf)[ \\t])`
  + `(${ARGS}(?:\\|[ \\t]*(?:head|tail|wc|grep|egrep|fgrep|sort|uniq|cut)(?=[ \\t\\n;&]|$)${ARGS})*)(?=$|[\\n;]|&(?!>))`, "g");
// Groups, substitutions, loops and heredocs can hand the output of the whole block to another command.
const BLOCK = /[`(){}]|<<|\b(do|then)\b/;

/** Prose (commit messages, arguments of reading commands) blanked out at the same length, so positions still match the text. */
function withoutProse(text: string) {
  const blank = (_match: string, before: string, prose: string) => before + "M".repeat(prose.length);
  let body = text;
  for (let round = 0; round < 4; round++) {
    const next = body.replace(GIT_MESSAGE, blank);
    if (next === body) break;
    body = next;
  }
  return BLOCK.test(text) ? body : body.replace(READ_ONLY, blank);
}

/** Second view without quotes and backslashes, so `r\\m` or `"git" push` are still seen; `at` maps back to the text. */
function unquoted(body: string) {
  const at: number[] = [];
  let plain = "";
  for (const match of body.matchAll(/\\\n|[^"'\\]/g)) {
    plain += /^[\\[,\]]/.test(match[0]) ? " " : match[0];
    at.push(match.index);
  }
  return { plain, at };
}

function riskyText(text: string): string | undefined {
  if (text.length > TEXT_MAX) return "perintah terlalu panjang";
  const body = withoutProse(text), { plain } = unquoted(body);
  return RISKY_TEXT.find(([, pattern]) => pattern.test(body) || pattern.test(plain))?.[0];
}

/** The generic wrapper carries the real tool name and its arguments one level down. */
function unwrap(name: string, args: Record<string, unknown>) {
  if (name !== "workspace_tool") return { tool: name, args };
  return { tool: String(args["tool"]), args: (args["input"] ?? {}) as Record<string, unknown> };
}

function riskyTool(tool: string) {
  return RISKY_TOOLS.has(tool) || tool.startsWith("evolution_") || (tool.startsWith("telegram_") && !tool.endsWith("_status"));
}

function textFields(args: Record<string, unknown>) {
  return ["command", "code", "args"].flatMap(key => {
    const value = args[key];
    const text = Array.isArray(value) ? value.join(" ") : value;
    return typeof text === "string" ? [text] : [];
  });
}

/** Why this call needs a tap, in words for the card; undefined when it is ordinary. */
export function riskReason(approval: ApprovalView): string | undefined {
  const { serverId, connectionId, name } = approval.proposal.tool;
  // External MCP tools act on other services and their names say nothing reliable.
  if (serverId !== "server-os" || !connectionId.startsWith("conn-os-")) return "alat layanan luar";
  const { tool, args } = unwrap(name, approval.arguments as Record<string, unknown>);
  if (riskyTool(tool)) return "aksi penting";
  if (tool === "os_file_write" || tool === "os_file_edit") {
    return typeof args["path"] !== "string" || SENSITIVE_PATH.test(args["path"]) ? "ubah file sensitif" : undefined;
  }
  return textFields(args).map(riskyText).find(Boolean);
}

export const riskyApproval = (approval: ApprovalView) => riskReason(approval) !== undefined;

const SECRET_VALUE = /(bearer\s+|(?:token|password|passwd|secret|api[_-]?key)["']?\s*[=:]\s*["']?)[^\s"';|&]+/gi;

type Range = readonly [start: number, end: number];
const GLOBAL_PATTERNS = RISKY_TEXT.map(([, pattern]) => new RegExp(pattern.source, `${pattern.flags}g`));

/** Every risky match as a position in the original text. */
function matches(text: string): Range[] {
  const body = withoutProse(text), { plain, at } = unquoted(body);
  return GLOBAL_PATTERNS.flatMap(pattern => [
    ...[...body.matchAll(pattern)].map((match): Range => [match.index, match.index + match[0].length]),
    ...[...plain.matchAll(pattern)].filter(match => match[0]).map((match): Range => [at[match.index]!, at[match.index + match[0].length - 1]! + 1]),
  ]);
}

/** Masks secrets in one excerpt, except a value where a risky match starts or ends (`TOKEN=$(rm -rf x)`). */
function masked(text: string, [start, end]: Range, risky: readonly Range[]) {
  return text.slice(start, end).replace(SECRET_VALUE, (match: string, prefix: string, offset: number) => {
    const from = start + offset + prefix.length, to = start + offset + match.length;
    const inside = (at: number) => at >= from && at < to;
    return risky.some(([first, last]) => inside(first) || inside(last - 1)) ? match : `${prefix}***`;
  });
}

/** Some text around each match, within its line. A long match keeps both ends, because the dangerous word can be at either. */
function windows(text: string, risky: readonly Range[]): Range[] {
  const ranges = risky.flatMap(([start, end]): Range[] => {
    while (start < end && /\s/.test(text[start]!)) start++;
    const left = Math.max(start - 60, text.lastIndexOf("\n", start - 1) + 1, 0);
    const newline = text.indexOf("\n", end), right = Math.min(end + 100, newline < 0 ? text.length : newline);
    return end - start > 200 ? [[left, start + 100], [end - 100, right]] : [[left, right]];
  }).sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Range[] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[1] <= last[1]) continue;
    if (last && range[0] <= last[1] && range[1] - last[0] <= 360) merged[merged.length - 1] = [last[0], range[1]];
    else merged.push(range);
  }
  return merged;
}

function excerpts(text: string): string[] {
  // Too long to search: both ends, and the card already says the command is too long.
  if (text.length > TEXT_MAX) return [`${text.slice(0, 200)}…`, `…${text.slice(-200)}`];
  const risky = matches(text);
  return windows(text, risky).map(([start, end]) => {
    const before = start > 0 && text[start - 1] !== "\n" ? "…" : "", after = end < text.length && text[end] !== "\n" ? "…" : "";
    return before + masked(text, [start, end], risky).replace(/\s*\n\s*/g, " ⏎ ").trim() + after;
  });
}

/** The parts of a long command that made it risky (secrets masked). Empty when the card shows the whole text anyway. */
export function riskyParts(approval: ApprovalView): string[] {
  const { args } = unwrap(approval.proposal.tool.name, approval.arguments as Record<string, unknown>);
  // The card lists only the first few items of an argument array, so those always get excerpts.
  const clipped = textFields(args).filter(text => Array.isArray(args["args"]) || text.length > 200 || text.includes("\n"));
  return clipped.flatMap(text => text.length > TEXT_MAX ? text.split(/(?<!\\)\n/) : [text]).flatMap(excerpts);
}
