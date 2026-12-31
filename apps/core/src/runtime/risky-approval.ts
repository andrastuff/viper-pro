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
  ["git push / ubah riwayat", /\bgit\b[^\n;|&]*\s(push|clean|reset|restore|rebase|filter-branch|switch\s+(-f|--force|--discard-changes)|worktree\s+remove|checkout\s+(-f\b|\.))|\bcheckout\s([^\n;|&]*\s)?--\s|\bgit\b[^\n;|&]*\s(branch\s+(-D|-d|--delete)|stash\s+(drop|clear)|tag\s+-d)/],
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
/** Time for the full check of one oversized command; what is left after it still gets the check in slices. */
const SEARCH_MS = 400;
// The check in slices costs the same per character for any text, so it needs no clock and a busy CPU cannot skip it.
const SLICE = 500;
const SLICE_OVERLAP = 150;
const SLICED_MAX = 200_000;
/** The card shows only the first few parts, so more matches than this in one line add nothing. */
const SLICED_MATCHES = 300;
const READERS = new Set(["cat", "grep", "egrep", "fgrep", "head", "tail", "ls", "wc", "stat", "diff", "echo", "printf", "cut", "sort", "uniq"]);
// Words that can run or redirect the output of a whole block.
const BLOCK_WORDS = new Set(["do", "then", "else", "eval", "exec", "source", ".", "alias", "trap", "coproc"]);
// Harmless `2>/dev/null` and `2>&1` count as spaces. No match means syntax this does not follow: groups, substitutions,
// heredocs, unclosed quotes. A line break right after `|` continues the pipeline.
const TOKEN = new RegExp([
  /(?<space>[ \t]+|(?<![^\s;|&])(?:2>(?:\/dev\/null|&1)(?=[\s;|&]|$)|#[^\n]*))/,
  /(?<word>'[^']*'|"(?:[^"\\`$]|\\[\s\S]|\$(?![({]))*"|\\[\s\S]|[^\s'"\\`(){}<>|&;]+)/,
  /(?<redirect>&>>?|>[>&]?|<(?!<)&?)/, /(?<pipe>\|&?(?!\|)(?:\s|#[^\n]*)*)/, /(?<end>\|\||&&?|[;\n])/,
].map(part => part.source).join("|"), "y");

interface Word { readonly start: number; end: number; literal: boolean }
interface Command { words: Word[]; redirected: boolean }

const emptyCommand = (): Command => ({ words: [], redirected: false });

/** Adds one piece to the open word, or starts one; `a"b"'c'` is a single word of three pieces. */
function grow({ words }: Command, open: Word | undefined, start: number, piece: string) {
  const word = open ?? { start, end: start, literal: true };
  if (!open) words.push(word);
  word.end += piece.length;
  word.literal &&= piece.startsWith("'") || !/[$\\]/.test(piece);
  return word;
}

/** Splits shell text into pipelines, following quotes from the start. Undefined for syntax it does not follow. */
function pipelines(text: string): Command[][] | undefined {
  let command = emptyCommand(), pipeline = [command], word: Word | undefined;
  const all = [pipeline];
  for (let at = 0; at < text.length;) {
    TOKEN.lastIndex = at;
    const kind = TOKEN.exec(text)?.groups;
    if (!kind) return undefined;
    const start = at;
    at = TOKEN.lastIndex;
    if (kind["word"]) {
      word = grow(command, word, start, kind["word"]);
      continue;
    }
    word = undefined;
    if (kind["redirect"]) command.redirected = true;
    if (kind["space"] || kind["redirect"]) continue;
    command = emptyCommand();
    if (kind["pipe"]) pipeline.push(command);
    else all.push(pipeline = [command]);
  }
  return all;
}

/**
 * Blanks prose at the same length, so positions still match the text: commit messages, and arguments of pipelines that only
 * read, print or filter to the screen. Output that reaches a file or another command (`echo 'DROP TABLE x' | mysql`) stays.
 */
function withoutProse(text: string) {
  const all = pipelines(text);
  if (!all) return text;
  const value = (word: Word | undefined) => word ? text.slice(word.start, word.end).replace(/["']/g, "") : "";
  const block = all.some(pipeline => pipeline.some(({ words }) => words.some(word => BLOCK_WORDS.has(value(word)))));
  const reads = ({ words, redirected }: Command) => {
    const name = value(words[0]), args = words.slice(1).map(value);
    if (redirected || !READERS.has(name) || !words.every(word => word.literal)) return false;
    if (name === "printf") return !args[0]?.startsWith("-");
    // `sort -o file` and `uniq in out` write files.
    return (name !== "sort" && name !== "uniq") || args.every(arg => /^-[a-np-zA-Z0-9,.]+$/.test(arg));
  };
  const prose = all.flatMap(pipeline => {
    if (!block && pipeline.every(reads)) return pipeline.flatMap(({ words }) => words.slice(1));
    return pipeline.flatMap(({ words }) => {
      if (value(words[0]) !== "git" || !words.some(word => /^(commit|tag|merge)$/.test(value(word)))) return [];
      return words.filter((word, index) => word.literal && index > 1 && /^(-\w*m|--message)$/.test(value(words[index - 1])));
    });
  });
  let body = "", from = 0;
  for (const { start, end } of prose) {
    body += text.slice(from, start) + "M".repeat(end - start);
    from = end;
  }
  return body + text.slice(from);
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

function riskyText({ text, shell }: Field): string | undefined {
  if (text.length > TEXT_MAX) return "perintah terlalu panjang";
  const body = shell ? withoutProse(text) : text, { plain } = unquoted(body);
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

interface Field { readonly text: string; readonly shell: boolean }

function textFields(args: Record<string, unknown>): Field[] {
  return ["command", "code", "args"].flatMap(key => {
    const value = args[key];
    const text = Array.isArray(value) ? value.join(" ") : value;
    return typeof text === "string" ? [{ text, shell: key === "command" }] : [];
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
function matches({ text, shell }: Field): Range[] {
  const body = shell ? withoutProse(text) : text, { plain, at } = unquoted(body);
  return GLOBAL_PATTERNS.flatMap(pattern => [
    ...[...body.matchAll(pattern)].map((match): Range => [match.index, match.index + match[0].length]),
    ...[...plain.matchAll(pattern)].filter(match => match[0]).map((match): Range => [at[match.index]!, at[match.index + match[0].length - 1]! + 1]),
  ]);
}

/** The same patterns on short overlapping slices. Only a match longer than the overlap can be missed. */
function slicedMatches(text: string): Range[] {
  const found: Range[] = [];
  for (let from = 0; from < text.length && found.length < SLICED_MATCHES; from += SLICE) {
    const slice = { text: text.slice(from, from + SLICE + SLICE_OVERLAP), shell: false };
    for (const [start, end] of matches(slice)) found.push([from + start, from + end]);
  }
  return found;
}

/** Secret values in the whole text, except one where a risky match starts or ends (`TOKEN=$(rm -rf x)`). */
function secrets(text: string, risky: readonly Range[]): Range[] {
  return [...text.matchAll(SECRET_VALUE)].flatMap((match): Range[] => {
    const from = match.index + match[1]!.length, to = match.index + match[0].length;
    const inside = (at: number) => at >= from && at < to;
    return risky.some(([first, last]) => inside(first) || inside(last - 1)) ? [] : [[from, to]];
  });
}

function masked(text: string, [start, end]: Range, hidden: readonly Range[]) {
  let shown = "", from = start;
  for (const [first, last] of hidden) {
    if (last <= from || first >= end) continue;
    shown += `${text.slice(from, Math.max(from, first))}***`;
    from = Math.min(end, last);
  }
  return shown + text.slice(from, end);
}

/** Some text around each match, within its line. A long match keeps both ends, because the dangerous word can be at either. */
function windows(text: string, risky: readonly Range[]): Range[] {
  const ranges = risky.flatMap(([start, end]): Range[] => {
    while (start < end && /\s/.test(text[start]!)) start++;
    const from = Math.max(start - 60, 0), left = from + text.slice(from, start).lastIndexOf("\n") + 1;
    const after = text.slice(end, end + 100), newline = after.indexOf("\n"), right = end + (newline < 0 ? after.length : newline);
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

function excerpts(text: string, risky: readonly Range[]): string[] {
  const hidden = secrets(text, risky);
  return windows(text, risky).map(([start, end]) => {
    const before = start > 0 && text[start - 1] !== "\n" ? "…" : "", after = end < text.length && text[end] !== "\n" ? "…" : "";
    return before + masked(text, [start, end], hidden).replace(/\s*\n\s*/g, " ⏎ ").trim() + after;
  });
}

/** The parts of a long command that made it risky (secrets masked). Empty when the card shows the whole text anyway. */
export function riskyParts(approval: ApprovalView): string[] {
  const { args } = unwrap(approval.proposal.tool.name, approval.arguments as Record<string, unknown>);
  // The card lists only the first few items of an argument array, so those always get excerpts.
  const clipped = textFields(args).filter(({ text }) => Array.isArray(args["args"]) || text.length > 200 || text.includes("\n"));
  const lines = clipped.flatMap(field => field.text.length > TEXT_MAX ? field.text.split(/(?<!\\)\n/).map(text => ({ ...field, text })) : [field]);
  const parts: string[] = [], stop = Date.now() + SEARCH_MS;
  let sliced = 0;
  for (const line of lines) {
    if (line.text.length <= TEXT_MAX && Date.now() <= stop) {
      parts.push(...excerpts(line.text, matches(line)));
      continue;
    }
    const text = line.text.slice(0, Math.max(0, SLICED_MAX - sliced));
    sliced += line.text.length;
    parts.push(...excerpts(text, slicedMatches(text)));
  }
  if (!sliced) return parts;
  return [`(perintah terlalu panjang, sebagian tidak diperiksa ${sliced > SLICED_MAX ? "sama sekali" : "penuh"})`, ...parts];
}
