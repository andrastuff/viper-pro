import { readOnlySegment, type ShellWord } from "./readonly-shell-args.js";

/**
 * Read-only shell commands (`grep`, `cat`, `ls`, `head`, …) run without an approval: an approval per lookup made models
 * that explore with the shell stop every step and exhaust their step budget waiting. Conservative by construction —
 * anything not provably read-only still asks:
 * - POSIX shells only (PowerShell has different quoting and aliases);
 * - no command substitution, backticks, process substitution, background `&`, newlines or redirections other than
 *   `2>&1` / `2>/dev/null` / `>/dev/null` and reading a file with `< file` (not `<<`, `<>`, `<&`, `<(`, /dev/tcp|udp);
 * - no variable, `$'..'` or brace expansion and no comments: they hide words from this check (`find $_`,
 *   `find {-delete,}`); only `$?` and a literal `$` pass;
 * - every command in `|`, `&&`, `||`, `;` chains is on the allowlist with only options known to read
 *   (readonly-shell-args.ts); `tee`, `xargs`, `awk` are not on it;
 * - git is excluded: repository config can run filters/fsmonitor/hooks even for read-only subcommands.
 * VIPER_AUTO_APPROVE_READONLY_SHELL=off restores an approval for every shell command.
 */
const SAFE_REDIRECT = /^(?:[12]?>\/dev\/null|2>&1)$/;
// Followed by one of these, bash keeps `$` as is.
const LITERAL_DOLLAR = /^[\s|\/.,:;%^=+~\]\\]$/;

interface ShellWords {
  segments: ShellWord[][];
  words: ShellWord[];
  word: string;
  glob: boolean;
  leadingGlob: boolean;
  quoted: boolean;
  quote: "'" | '"' | undefined;
  inputTarget: boolean;
  badTarget: boolean;
}

function clearWord(state: ShellWords) {
  state.word = "";
  state.quoted = state.glob = state.leadingGlob = false;
}

function endWord(state: ShellWords) {
  if (state.word || state.quoted) {
    if (!state.inputTarget) state.words.push({ text: state.word, glob: state.glob, leadingGlob: state.leadingGlob });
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
  else if (state.quote === '"' && ch === "\\" && next === "\n") return 0;
  // Inside double quotes bash drops the backslash only before these.
  else if (state.quote === '"' && ch === "\\" && next && '$\x60"\\'.includes(next)) {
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

function appendPlain(state: ShellWords, ch: string) {
  const comment = ch === "#" && !state.word && !state.quoted;
  if (comment || /^[(){\r\n]$/.test(ch)) return 0;
  if (/^[*?[]$/.test(ch)) {
    state.leadingGlob ||= !state.word;
    state.glob = true;
  }
  state.word += ch;
  return 1;
}

function separatedWord(state: ShellWords, command: string, offset: number, ch: string, next: string | undefined) {
  if (/^[ \t]$/.test(ch)) { endWord(state); return 1; }
  if (/^[|;&]$/.test(ch)) return separateCommands(state, ch, next);
  if (ch === "<") return readFromFile(state, next);
  if (ch === ">") return discardOutput(state, command.slice(offset));
  return appendPlain(state, ch);
}

function expands(state: ShellWords, ch: string, next: string | undefined) {
  if (ch !== "$") return ch === "\x60";
  if (next === undefined || next === "?" || LITERAL_DOLLAR.test(next)) return false;
  return state.quote !== '"' || !/^["')]$/.test(next);
}

function consumeWord(state: ShellWords, command: string, offset: number) {
  const ch = command[offset]!, next = command[offset + 1];
  if (state.quote === "'") return appendQuoted(state, ch, next);
  if (expands(state, ch, next)) return 0;
  if (state.quote === '"') return appendQuoted(state, ch, next);
  if (ch === "'" || ch === '"') { state.quote = ch; state.quoted = true; return 1; }
  if (ch !== "\\") return separatedWord(state, command, offset, ch, next);
  if (next === undefined || next === "\n") return 0;
  state.word += next;
  return 2;
}

/** Splits commands at unquoted shell separators. A failed parse requires manual approval. */
export function parseShell(command: string): ShellWord[][] | undefined {
  const state: ShellWords = { segments: [], words: [], word: "", glob: false, leadingGlob: false, quoted: false, quote: undefined, inputTarget: false, badTarget: false };
  for (let offset = 0; offset < command.length;) {
    const consumed = consumeWord(state, command, offset);
    if (!consumed) return undefined;
    offset += consumed;
  }
  if (state.quote || !endSegment(state)) return undefined;
  return state.segments;
}

export function isReadOnlyShellCommand(command: unknown, platform: NodeJS.Platform = process.platform): boolean {
  if (typeof command !== "string" || platform === "win32" || command.length > 2000) return false;
  const segments = parseShell(command.trim());
  return Boolean(segments?.length && segments.every(readOnlySegment));
}

export function autoApprovedReadOnlyShell(config: { readonly requireDocker: boolean }, name: string, args: Record<string, unknown> | undefined,
  env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (name !== "os_shell_exec" || config.requireDocker || env.VIPER_AUTO_APPROVE_READONLY_SHELL?.trim().toLowerCase() === "off") return false;
  return isReadOnlyShellCommand(args?.["command"], platform);
}
