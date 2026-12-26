/**
 * Argument rules for the read-only shell allowlist. Every rule lists what is allowed; nothing is matched against known-bad
 * flags, because GNU tools accept abbreviations (`sort --outpu=f`), clusters (`tree -ao f`) and positional writes
 * (`date 010100002030`, `uniq - out`) that such lists kept missing (audit 2026-12-26).
 */
export interface ShellWord {
  text: string;
  /** Contains an unquoted `*`, `?` or `[`: may expand to several words. */
  glob: boolean;
  /** Starts with that glob: a file named like an option (`-delete`) could match. */
  leadingGlob: boolean;
}
type ArgumentsCheck = (args: string[]) => boolean;

// No option or operand of these writes a file, changes state or runs a program of the caller's choice.
const ANY_ARGUMENTS = new Set(["cat", "head", "tail", "grep", "egrep", "fgrep", "ls", "wc", "cut", "tr", "nl", "column",
  "stat", "du", "df", "pwd", "echo", "which", "type", "basename", "dirname", "readlink", "realpath", "diff", "cmp",
  "md5sum", "sha1sum", "sha256sum", "id", "whoami", "uname", "uptime", "free", "ps", "netstat", "who", "w", "last",
  "groups", "true", "cd", "jq", "nproc", "lscpu", "lsblk", "getent", "pgrep"]);
// Operand count or position decides what these do, so even `a*` is unsafe.
const NO_GLOB = new Set(["uniq", "date", "hostname", "ip", "printf", "test", "[", "service", "supervisorctl", "docker", "systemctl"]);

const IP_OBJECTS = /^(?:a|addr|address|l|link|r|route|ru|rule|n|neigh)$/;
const SYSTEMCTL_READ = new Set(["status", "show", "cat", "list-units", "list-unit-files", "list-timers", "is-active", "is-enabled", "is-failed"]);
// Without a subcommand supervisorctl opens an interactive shell; only explicit read-only actions pass.
const SUPERVISOR_READ = new Set(["status", "avail", "pid", "version", "tail"]);
const DOCKER_READ = new Set(["ps", "images", "logs", "inspect", "stats", "version", "info"]);
const APT_CACHE_READS = new Set(["policy", "show", "search", "depends", "rdepends", "madison"]);

const isOption = (arg: string) => arg !== "-" && arg.startsWith("-");
const optionsMatch = (args: string[], allowed: RegExp) => args.every(arg => !isOption(arg) || allowed.test(arg));
const only = (allowed: RegExp): ArgumentsCheck => args => optionsMatch(args, allowed);

/** Operands without the values of separate options; undefined when a value looks like an option (`-p -n stop`). */
function operands(args: string[], takesValue: RegExp): string[] | undefined {
  const found: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (!isOption(args[i]!)) found.push(args[i]!);
    else if (takesValue.test(args[i]!) && (++i >= args.length || args[i]!.startsWith("-"))) return undefined;
  }
  return found;
}

// An operand without `+` sets the clock.
function readsDate(args: string[]) {
  return optionsMatch(args, /^-(?:u|R|[dr].*|I\w*|-utc|-(?:date|reference|iso-8601|rfc-3339)=.*)$/)
    && Boolean(operands(args, /^-[dr]$/)?.every(arg => arg.startsWith("+")));
}

// `ip link s` means `set`: actions must be spelled out.
function readsIp(args: string[]) {
  const start = args.findIndex(arg => !/^-(?:4|6|o|s|d|j|p|br|brief|oneline|details|stats|json|pretty)$/.test(arg));
  if (start < 0 || !IP_OBJECTS.test(args[start]!)) return false;
  return args.length === start + 1 || /^(?:show|list|ls|get)$/.test(args[start + 1]!);
}

// `-v name` and `%n` assign to a variable, whose array subscript bash evaluates as code.
function printsFormat(args: string[]) {
  return args.length > 0 && !args[0]!.startsWith("-") && !/%[^a-zA-Z%]*[hlLjzt]*n/.test(args[0]!);
}

function printsWithSed(args: string[]) {
  if (!optionsMatch(args, /^-[nErsuz]*e?$/) || !args.some(arg => /^-[a-zA-Z]*n/.test(arg))) return false;
  const files = operands(args, /^-[a-zA-Z]*e$/);
  if (!files) return false;
  const scripts = args.filter((_, i) => /^-[a-zA-Z]*e$/.test(args[i - 1] ?? ""));
  const effective = scripts.length ? scripts : files.slice(0, 1);
  return effective.length > 0 && effective.every(text => /^(?:[0-9$]+(?:,[0-9$+]+)?p;?)+$/.test(text.replace(/\s+/g, "")));
}

function readsSystemctl(args: string[]) {
  const allowed = /^-(?:[alq]+|[pnto].*|-(?:all|full|failed|no-pager|no-legend|plain|value|quiet|(?:property|type|state|lines|output)=.*))$/;
  const words = operands(args, /^-[pnto]$/);
  return words !== undefined && optionsMatch(args, allowed) && SYSTEMCTL_READ.has(words[0] ?? "list-units");
}

const FIND_WORDS = "name|iname|path|ipath|wholename|regex|iregex|regextype|type|xtype|maxdepth|mindepth|size|empty|perm|user|group"
  + "|uid|gid|nouser|nogroup|links|inum|samefile|newer\\w*|mtime|mmin|atime|amin|ctime|cmin|readable|writable|executable|not|and|or|a|o"
  + "|prune|quit|print|print0|printf|ls|xdev|mount|depth|daystart|follow|true|false|H|L|P";
const RG_LONG = "files|files-with-matches|files-without-match|count|count-matches|line-number|no-line-number|ignore-case|smart-case"
  + "|case-sensitive|fixed-strings|word-regexp|line-regexp|invert-match|only-matching|multiline|pcre2|hidden|no-ignore|no-heading|heading"
  + "|no-messages|no-filename|with-filename|json|stats|trim|column|follow|text|version|type-list"
  + "|(?:glob|iglob|type|type-not|regexp|max-count|max-depth|max-columns|after-context|before-context|context|color|sort|sortr)(?:=.*)?";
const JOURNAL_LONG = "no-pager|no-hostname|no-full|full|all|quiet|reverse|merge|dmesg|catalog|utc|pager-end|follow|no-tail|list-boots"
  + "|disk-usage|header|system|user|(?:unit|user-unit|since|until|lines|output|output-fields|priority|identifier|grep|boot"
  + "|case-sensitive|facility|field)(?:=.*)?";
const SORT_LONG = "unique|reverse|numeric-sort|human-numeric-sort|general-numeric-sort|version-sort|month-sort|stable|ignore-case"
  + "|ignore-leading-blanks|dictionary-order|zero-terminated|(?:key|field-separator)=.*";
const testsFile = only(/^-(?:[a-np-uw-zGLNOS]|\d+|eq|ne|lt|le|gt|ge|nt|ot|ef)$/);

const checks = new Map<string, ArgumentsCheck>([
  ["find", only(new RegExp(`^-(?:${FIND_WORDS}|\\d.*|[ugoa]*[=+][rwxst]+)$`))],
  ["sort", only(new RegExp(`^-(?:[bcCdfghiMmnRrsuVz]*(?:k[\\d.,bdfgiMhnRrV]*|t.?)?|-(?:${SORT_LONG}))$`))],
  // A second operand is the output file, also after `-`.
  ["uniq", args => optionsMatch(args, /^-(?:[cdDuiz]+|[cdDuiz]*[fsw]\d+|-(?:count|repeated|unique|ignore-case))$/)
    && args.filter(arg => !isOption(arg)).length <= 1],
  ["sed", printsWithSed],
  ["tree", only(/^-(?:[adfhsiCDtrpugFNn]+|[LIP]|-(?:noreport|dirsfirst|gitignore|prune|du|version))$/)],
  ["file", only(/^-(?:[bihLkNr0]+|-(?:brief|mime|mime-type|mime-encoding|dereference|no-dereference))$/)],
  ["rg", only(new RegExp(`^-(?:[^-].*|-(?:${RG_LONG}))$`))],
  ["journalctl", only(new RegExp(`^-(?:[^-].*|-(?:${JOURNAL_LONG}))$`))],
  ["ss", only(/^-(?:[ltunpaeHxoimsrOwZ046]+|-(?:listening|tcp|udp|numeric|processes|all|no-header|summary|unix|ipv4|ipv6|extended|info))$/)],
  ["lsof", only(/^-[^-D][^D]*$/)],
  ["test", testsFile],
  ["[", testsFile],
  ["date", readsDate],
  ["hostname", args => args.every(arg => /^-(?:[IifsdA]|-fqdn|-short|-domain|-all-ip-addresses|-ip-address|-all-fqdns)$/.test(arg))],
  ["ip", readsIp],
  ["printf", printsFormat],
  ["dpkg", args => /^-(?:l|L|s|S|-list|-listfiles|-status|-search)$/.test(args[0] ?? "") && !args.slice(1).some(isOption)],
  ["apt-cache", args => APT_CACHE_READS.has(args[0] ?? "") && optionsMatch(args, /^--(?:installed|names-only)$/)],
  ["systemctl", readsSystemctl],
  ["supervisorctl", args => SUPERVISOR_READ.has(args[0] ?? "") && optionsMatch(args, /^-\d+$/)],
  ["service", args => args.length === 2 && /^\w[\w@-]*(?:\.\w[\w@-]*)*$/.test(args[0]!) && args[1] === "status"],
  // Options before the subcommand can select another daemon.
  ["docker", args => DOCKER_READ.has(args[0] ?? "")],
]);

function globsAreSafe(name: string, args: ShellWord[]) {
  if (NO_GLOB.has(name)) return !args.some(arg => arg.glob);
  // `find . -name *.ts`: every match ends in `.ts`, so none can equal a find action.
  return args.every(arg => !arg.leadingGlob || (name === "find" && /^\*\.\w+$/.test(arg.text)));
}

export function readOnlySegment([command, ...args]: ShellWord[]): boolean {
  const name = command!.text.replace(/^\/(?:usr\/)?s?bin\//, "");
  if (ANY_ARGUMENTS.has(name)) return true;
  const check = checks.get(name);
  return check !== undefined && globsAreSafe(name, args) && check(args.map(arg => arg.text));
}
