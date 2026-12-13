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

/** Splits into commands (on unquoted `|`, `||`, `&&`, `;`), each as words with quotes removed; undefined = unsafe. */
function parse(command: string): string[][] | undefined {
  const segments: string[][] = [];
  let words: string[] = [], word = "", quoted = false, quote: "'" | "\"" | undefined;
  // `< file` only feeds stdin: the file name is checked here and kept out of the command's arguments.
  let inputTarget = false, badTarget = false;
  const endWord = () => {
    if (word || quoted) {
      if (!inputTarget) words.push(word);
      else if (!word || /^\/dev\/(?:tcp|udp)\//.test(word)) badTarget = true; // bash opens a network socket for these
      inputTarget = false;
    }
    word = ""; quoted = false;
  };
  const endSegment = () => { endWord(); if (inputTarget || badTarget || !words.length) return false; segments.push(words); words = []; return true; };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!, next = command[i + 1];
    if (quote === "'") { if (ch === "'") quote = undefined; else word += ch; continue; }
    if (ch === "`" || (ch === "$" && next === "(")) return undefined;
    if (quote === "\"") {
      if (ch === "\"") quote = undefined;
      else if (ch === "\\" && next !== undefined) { word += next; i += 1; }
      else word += ch;
      continue;
    }
    if (ch === "'" || ch === "\"") { quote = ch; quoted = true; continue; }
    if (ch === "\\") { if (next === undefined || next === "\n") return undefined; word += next; i += 1; continue; }
    if (ch === "\n" || ch === "\r" || ch === "(" || ch === ")") return undefined;
    if (ch === " " || ch === "\t") { endWord(); continue; }
    if (ch === "|" || ch === ";" || (ch === "&" && next === "&")) {
      if ((ch === "|" && next === "|") || ch === "&") i += 1;
      if (!endSegment()) return undefined;
      continue;
    }
    if (ch === "<") {
      // Plain `< file` / `0< file` only; here-docs, read-write `<>`, fd duplication and process substitution still ask.
      if (inputTarget || (word && (quoted || word !== "0")) || next === "<" || next === ">" || next === "&" || next === "(") return undefined;
      word = ""; quoted = false; inputTarget = true;
      continue;
    }
    if (ch === "&") return undefined; // background jobs
    if (ch === ">") {
      // Only discarding/merging output: `2>&1`, `>/dev/null`, `2>/dev/null` (the fd digit is the word just before).
      const fd = !quoted && /^[12]$/.test(word) ? word : "";
      if (word && !fd) return undefined; // `x>file` glued to a word
      const rest = /^(?:>&1|>[ \t]*\/dev\/null)(?=$|[ \t|;&])/.exec(command.slice(i));
      if (!rest || !SAFE_REDIRECT.test(`${fd}${rest[0].replace(/[ \t]+/g, "")}`)) return undefined;
      word = ""; quoted = false; i += rest[0].length - 1;
      continue;
    }
    word += ch;
  }
  if (quote) return undefined;
  if (!endSegment() && (segments.length || inputTarget || badTarget)) return undefined;
  if (badTarget) return undefined;
  return segments.length ? segments : undefined;
}

function safeSegment([name, ...args]: string[]): boolean {
  const base = name!.replace(/^.*\//, "");
  if (base !== name && !/^\/(?:usr\/)?s?bin\//.test(name!)) return false; // ./script or ~/bin/x is arbitrary code
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(name!)) return false; // VAR=… prefixes can change behaviour (PAGER, LD_PRELOAD)
  if (PLAIN.has(base)) {
    if (base === "date" && args.some(arg => /^-[a-zA-Z]*s/.test(arg) || arg.startsWith("--set"))) return false;
    if (base === "hostname" && !args.every(arg => /^-(?:[IifsdA]|-fqdn|-short|-domain|-all-ip-addresses|-ip-address|-all-fqdns)$/.test(arg))) return false;
    if (base === "ip" && args.includes("exec")) return false;
    if (base === "ss" && args.some(arg => arg === "--kill" || /^-[a-zA-Z]*K/.test(arg))) return false;
    if (base === "tree" && args.some(arg => arg === "-o" || arg.startsWith("--output"))) return false;
    if (base === "file" && args.some(arg => /^-[a-zA-Z]*C/.test(arg) || arg === "--compile")) return false;
    if (base === "uniq" && args.filter(arg => !arg.startsWith("-")).length > 1) return false; // `uniq in out` writes out
    if (base === "ip" && args.some(arg => ["add", "del", "delete", "set", "change", "replace", "flush", "append"].includes(arg))) return false;
    if (base === "journalctl" && args.some(arg => /^--(?:vacuum|rotate|flush|sync|relinquish|setup-keys|update-catalog)/.test(arg))) return false;
    if (base === "rg" && args.some(arg => arg.startsWith("--pre"))) return false;
    if (base === "dpkg" && !/^-(?:l|L|s|S|-list|-listfiles|-status|-search)$/.test(args[0] ?? "")) return false;
    if (base === "apt-cache" && !["policy", "show", "search", "depends", "rdepends", "madison"].includes(args[0] ?? "")) return false;
    return true;
  }
  switch (base) {
    case "find": return !args.some(arg => FIND_UNSAFE.has(arg));
    case "sort": return !args.some(arg => arg.startsWith("--output") || arg.startsWith("--compress-program") || /^-[a-zA-Z]*o/.test(arg) && !arg.startsWith("--"));
    case "sed": {
      if (args.some(arg => /^-(?:[a-zA-Z]*i|-in-place)/.test(arg) || arg === "-f" || arg.startsWith("--file"))) return false;
      const scripts = args.flatMap((arg, i) => arg === "-e" ? [args[i + 1] ?? ""] : []);
      const script = scripts.length ? scripts : args.filter(arg => !arg.startsWith("-")).slice(0, 1);
      return args.includes("-n") && script.length > 0 && script.every(text => /^(?:[0-9$]+(?:,[0-9$+]+)?p;?)+$/.test(text.replace(/\s+/g, "")));
    }
    case "systemctl": return SYSTEMCTL_READ.has(args.find(arg => !arg.startsWith("-")) ?? "status");
    case "supervisorctl": {
      const action = args.find(arg => !arg.startsWith("-"));
      return !args.some(arg => /^-(?:[a-zA-Z]*[csup]|-serverurl|-configuration|-username|-password)/.test(arg))
        && action !== undefined && SUPERVISOR_READ.has(action);
    }
    case "service": return args.length === 2 && args[1] === "status";
    case "docker": return DOCKER_READ.has(args.find(arg => !arg.startsWith("-")) ?? "");
    default: return false;
  }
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
