/**
 * Read-only shell commands (`grep`, `cat`, `ls`, `head`, …) run without an approval: an approval per lookup made models
 * that explore with the shell stop every step and exhaust their step budget waiting. Conservative by construction —
 * anything not provably read-only still asks:
 * - POSIX shells only (PowerShell has different quoting and aliases);
 * - no command substitution, backticks, process substitution, background `&`, newlines or redirections other than
 *   `2>&1` / `2>/dev/null` / `>/dev/null` and reading a file with `< file` (not `<<`, `<>`, `<&`, `<(`, /dev/tcp|udp);
 * - every command in `|`, `&&`, `||`, `;` chains is on the allowlist with no writing/executing flags
 *   (`find -exec/-delete`, `sed -i`/non-print scripts, `sort -o`, `tee`, `xargs`, `awk` are not);
 * - git is excluded: repository config can run filters/fsmonitor/hooks even for read-only subcommands.
 * VIPER_AUTO_APPROVE_READONLY_SHELL=off restores an approval for every shell command.
 */
const PLAIN = new Set(["cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "ls", "wc", "cut", "uniq", "tr", "nl", "column",
  "stat", "file", "du", "df", "pwd", "echo", "printf", "which", "type", "basename", "dirname", "readlink", "realpath", "tree",
  "diff", "cmp", "md5sum", "sha1sum", "sha256sum", "date", "id", "whoami", "hostname", "uname", "uptime", "free", "ps",
  "ss", "netstat", "lsof", "who", "w", "last", "groups", "true", "test", "[", "cd", "jq", "journalctl", "nproc", "lscpu", "lsblk", "ip", "getent", "dpkg", "apt-cache", "pgrep"]);
const SAFE_REDIRECT = /^(?:[12]?>\/dev\/null|2>&1)$/;
const FIND_UNSAFE = new Set(["-exec", "-execdir", "-ok", "-okdir", "-delete", "-fprint", "-fprint0", "-fprintf", "-fls"]);
const SYSTEMCTL_READ = new Set(["status", "show", "cat", "list-units", "list-unit-files", "list-timers", "is-active", "is-enabled", "is-failed"]);
// Without a subcommand supervisorctl opens an interactive shell; only explicit read-only actions pass.
const SUPERVISOR_READ = new Set(["status", "avail", "pid", "version", "tail"]);
const DOCKER_READ = new Set(["ps", "images", "logs", "inspect", "stats", "version", "info"]);

interface ShellWords {
  segments: string[][];
  words: string[];
  word: string;
  quoted: boolean;
  quote: "'" | '"' | undefined;
  inputTarget: boolean;
  badTarget: boolean;
}

function clearWord(state: ShellWords) {
  state.word = "";
  state.quoted = false;
}

function endWord(state: ShellWords) {
  if (state.word || state.quoted) {
    if (!state.inputTarget) state.words.push(state.word);
    else if (!state.word || /^\/dev\/(?:tcp|udp)\//.test(state.word)) state.badTarget = true;
    state.inputTarget = false;
  }
  clearWord(state);
}

function endSegment(state: ShellWords) {
  endWord(state);
  if (state.inputTarget || state.badTarget || !state.words.length) return false;
  state.segments.push(state.words);
  state.words = [];
  return true;
}

function appendQuoted(state: ShellWords, ch: string, next: string | undefined) {
  if (ch === state.quote) state.quote = undefined;
  else if (state.quote === '"' && ch === "\\" && next !== undefined) {
    state.word += next;
    return 2;
  } else state.word += ch;
  return 1;
}

// Plain stdin only. Keep the destination out of the command's argument checks.
function readFromFile(state: ShellWords, next: string | undefined) {
  if (state.inputTarget || (state.word && (state.quoted || state.word !== "0"))) return 0;
  if (next && "<>&(".includes(next)) return 0;
  clearWord(state);
  state.inputTarget = true;
  return 1;
}

function discardOutput(state: ShellWords, suffix: string) {
  const fd = !state.quoted && /^[12]$/.test(state.word) ? state.word : "";
  if (state.word && !fd) return 0;
  const rest = /^(?:>&1|>[ \t]*\/dev\/null)(?=$|[ \t|;&])/.exec(suffix);
  if (!rest || !SAFE_REDIRECT.test(fd + rest[0].replace(/[ \t]+/g, ""))) return 0;
  clearWord(state);
  return rest[0].length;
}

function separateCommands(state: ShellWords, ch: string, next: string | undefined) {
  if (ch === "&" && next !== "&") return 0;
  if (!endSegment(state)) return 0;
  return ch !== ";" && ch === next ? 2 : 1;
}

function separatedWord(state: ShellWords, command: string, offset: number, ch: string, next: string | undefined) {
  if (/^[ \t]$/.test(ch)) { endWord(state); return 1; }
  if (/^[|;&]$/.test(ch)) return separateCommands(state, ch, next);
  if (ch === "<") return readFromFile(state, next);
  if (ch === ">") return discardOutput(state, command.slice(offset));
  if (/^[()\r\n]$/.test(ch)) return 0;
  state.word += ch;
  return 1;
}

function consumeWord(state: ShellWords, command: string, offset: number) {
  const ch = command[offset]!, next = command[offset + 1];
  if (state.quote === "'") return appendQuoted(state, ch, next);
  if (ch === "\x60" || command.startsWith("$(", offset)) return 0;
  if (state.quote === '"') return appendQuoted(state, ch, next);
  if (ch === "'" || ch === '"') { state.quote = ch; state.quoted = true; return 1; }
  if (ch !== "\\") return separatedWord(state, command, offset, ch, next);
  if (next === undefined || next === "\n") return 0;
  state.word += next;
  return 2;
}

/** Splits commands at unquoted shell separators. A failed parse requires manual approval. */
function parse(command: string): string[][] | undefined {
  const state: ShellWords = { segments: [], words: [], word: "", quoted: false, quote: undefined, inputTarget: false, badTarget: false };
  for (let offset = 0; offset < command.length;) {
    const consumed = consumeWord(state, command, offset);
    if (!consumed) return undefined;
    offset += consumed;
  }
  if (state.quote || !endSegment(state)) return undefined;
  return state.segments;
}

type ArgumentsCheck = (args: string[]) => boolean;
const IP_WRITES = new Set(["add", "del", "delete", "set", "change", "replace", "flush", "append"]);
const APT_CACHE_READS = new Set(["policy", "show", "search", "depends", "rdepends", "madison"]);

const plainChecks = new Map<string, ArgumentsCheck>([
  ["date", args => !args.some(arg => /^-[a-zA-Z]*s/.test(arg) || arg.startsWith("--set"))],
  ["hostname", args => args.every(arg => /^-(?:[IifsdA]|-fqdn|-short|-domain|-all-ip-addresses|-ip-address|-all-fqdns)$/.test(arg))],
  ["ip", args => !args.some(arg => arg === "exec" || IP_WRITES.has(arg))],
  ["ss", args => !args.some(arg => arg === "--kill" || /^-[a-zA-Z]*K/.test(arg))],
  ["tree", args => !args.some(arg => arg === "-o" || arg.startsWith("--output"))],
  ["file", args => !args.some(arg => /^-[a-zA-Z]*C/.test(arg) || arg === "--compile")],
  ["uniq", args => args.filter(arg => !arg.startsWith("-")).length <= 1],
  ["journalctl", args => !args.some(arg => /^--(?:vacuum|rotate|flush|sync|relinquish|setup-keys|update-catalog)/.test(arg))],
  ["rg", args => !args.some(arg => arg.startsWith("--pre"))],
  ["dpkg", args => /^-(?:l|L|s|S|-list|-listfiles|-status|-search)$/.test(args[0] ?? "")],
  ["apt-cache", args => APT_CACHE_READS.has(args[0] ?? "")],
]);

function positional(args: string[]) {
  return args.filter(arg => !arg.startsWith("-"));
}

function printsWithSed(args: string[]) {
  if (args.some(arg => /^-(?:[a-zA-Z]*i|-in-place)/.test(arg) || arg === "-f" || arg.startsWith("--file"))) return false;
  const scripts = args.flatMap((arg, i) => arg === "-e" ? [args[i + 1] ?? ""] : []);
  const effective = scripts.length ? scripts : positional(args).slice(0, 1);
  return args.includes("-n") && effective.length > 0
    && effective.every(text => /^(?:[0-9$]+(?:,[0-9$+]+)?p;?)+$/.test(text.replace(/\s+/g, "")));
}

function readsSupervisor(args: string[]) {
  const action = positional(args)[0];
  return action !== undefined && SUPERVISOR_READ.has(action)
    && !args.some(arg => /^-(?:[a-zA-Z]*[csup]|-serverurl|-configuration|-username|-password)/.test(arg));
}

const subcommandChecks = new Map<string, ArgumentsCheck>([
  ["find", args => !args.some(arg => FIND_UNSAFE.has(arg))],
  ["sort", args => !args.some(arg => arg.startsWith("--output") || arg.startsWith("--compress-program")
    || /^-[a-zA-Z]*o/.test(arg) && !arg.startsWith("--"))],
  ["sed", printsWithSed],
  ["systemctl", args => SYSTEMCTL_READ.has(positional(args)[0] ?? "status")],
  ["supervisorctl", readsSupervisor],
  ["service", args => args.length === 2 && args[1] === "status"],
  ["docker", args => DOCKER_READ.has(positional(args)[0] ?? "")],
]);

function safeSegment([name, ...args]: string[]): boolean {
  const base = name!.replace(/^.*\//, "");
  if (base !== name && !/^\/(?:usr\/)?s?bin\//.test(name!)) return false;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(name!)) return false;
  const check = plainChecks.get(base) ?? subcommandChecks.get(base);
  return check ? check(args) : PLAIN.has(base);
}

export function isReadOnlyShellCommand(command: unknown, platform: NodeJS.Platform = process.platform): boolean {
  if (typeof command !== "string" || platform === "win32" || command.length > 2000) return false;
  const segments = parse(command.trim());
  return Boolean(segments?.length && segments.every(safeSegment));
}

export function autoApprovedReadOnlyShell(config: { readonly requireDocker: boolean }, name: string, args: Record<string, unknown> | undefined,
  env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (name !== "os_shell_exec" || config.requireDocker || env.VIPER_AUTO_APPROVE_READONLY_SHELL?.trim().toLowerCase() === "off") return false;
  return isReadOnlyShellCommand(args?.["command"], platform);
}
