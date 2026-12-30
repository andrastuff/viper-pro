/**
 * Exit status 1 from grep/rg/diff/cmp/test is a normal answer ("no match", "files differ", "condition false"), not a failure.
 * Measured 2026-12-22 (14 days, 256 partial runs): ~60 shell-only "failures" were exactly this and turned correct runs into `partial`.
 *
 * Deliberately narrow so a real failure is never hidden: POSIX shells only; exit code exactly 1; empty stderr (a real error such as a
 * bad pattern or missing file exits 2 or writes stderr); not timed out/cancelled/truncated; the LAST statement decides the status, so
 * it must be a pipeline ending in one of the predicate programs. Only a plain `cd dir &&` may precede it inside that statement (a
 * failed cd writes stderr); `&&`/`||` in earlier statements do not affect the status (2026-12-23: `cd x && ls; grep y f` was the
 * largest group of partial runs). `exit`/`return`/`exec`/`trap`, `set -e`, `pipefail`, here-docs, groups and substitutions stay failures.
 */
const PREDICATES = new Set(["grep", "egrep", "fgrep", "rg", "diff", "cmp", "test", "[", "[["]);

const CONTINUES = new Set(["&&", "||", "|"]);
const PLAIN_CD = /^\s*cd\s+[^\s<>&]+\s*$/;
const LEAVES_EARLY = /(?:^|[\s;&|])(?:exit|return|exec|trap)\b/;

interface Segment { text: string; separator: string }

/** Substitutions, groups and here-docs: which program sets the status can no longer be read from the text. */
function ambiguousAt(command: string, index: number): boolean {
  return "`({".includes(command[index]!) || ["$(", "<<"].includes(command.slice(index, index + 2));
}

function separatorAt(command: string, index: number): string {
  const pair = command.slice(index, index + 2);
  if (pair === "&&" || pair === "||") return pair;
  const ch = command[index]!;
  return ";\n|".includes(ch) ? ch : "";
}

/** Index after the quoted text that starts at `start`; undefined when the quote is never closed. */
function quoteEnd(command: string, start: number): number | undefined {
  const quote = command[start];
  for (let i = start + 1; i < command.length; i++) {
    if (command[i] === "\\" && quote === "\"") i++;
    else if (command[i] === quote) return i + 1;
  }
  return undefined;
}

/** Index after the escaped character, quoted text or plain character at `index`. */
function literalEnd(command: string, index: number): number | undefined {
  const ch = command[index]!;
  if (ch === "\\") return index + 2;
  return ch === "'" || ch === "\"" ? quoteEnd(command, index) : index + 1;
}

/** Quote-aware split on top-level `;`, newline, `|`, `&&`, `||`; returns undefined when an ambiguous construct is present. */
function topLevelSegments(command: string): Segment[] | undefined {
  const segments: Segment[] = [];
  let current = "";
  for (let i = 0; i < command.length;) {
    if (ambiguousAt(command, i)) return undefined;
    const separator = separatorAt(command, i);
    if (separator === "") {
      const end = literalEnd(command, i);
      if (end === undefined) return undefined;
      current += command.slice(i, end);
      i = end;
      continue;
    }
    i += separator.length;
    // A newline right after `&&`, `||` or `|` continues the statement; treating it as an end would hide the operator.
    if (separator === "\n" && current.trim() === "" && CONTINUES.has(segments.at(-1)?.separator ?? "")) continue;
    segments.push({ text: current, separator });
    current = "";
  }
  segments.push({ text: current, separator: "" });
  return segments;
}

function programOf(segment: string): string | undefined {
  const words = segment.trim().split(/\s+/);
  let index = 0;
  while (index < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index]!)) index++;
  const word = words[index];
  return word === undefined ? undefined : word.replace(/^.*\//, "");
}

/** Exit 1 of a run that finished by itself and reported nothing on stderr. */
function quietExitOne(result: Record<string, unknown>): boolean {
  if (result.exitCode !== 1) return false;
  if (result.timedOut === true || result.cancelled === true || result.truncated === true) return false;
  return typeof result.stderr !== "string" || result.stderr.trim() === "";
}

/** True when only pipes or a plain `cd dir &&` come before the last segment inside its statement. */
function lastDecides(segments: readonly Segment[]): boolean {
  for (let i = segments.length - 2; i >= 0 && CONTINUES.has(segments[i]!.separator); i--) {
    const { text, separator } = segments[i]!;
    if (separator !== "|" && !(separator === "&&" && PLAIN_CD.test(text))) return false;
  }
  return true;
}

/** The program that decides the status, or undefined when an earlier part of the last statement could have set it. */
function decidingProgram(command: string): string | undefined {
  const segments = topLevelSegments(command)?.filter(segment => segment.text.trim() !== "");
  const last = segments?.at(-1);
  if (!segments || !last || CONTINUES.has(last.separator)) return undefined;
  return lastDecides(segments) ? programOf(last.text) : undefined;
}

/** set -e / -o errexit / pipefail, a shell started with -e, or an early leave: an earlier silent failure can be the exit 1. */
function statusReadable(command: string): boolean {
  const plain = command.replace(/^\s*#.*$/gm, "");
  return !/\b(?:set\s+(?:-[A-Za-z]*e|-o\s+errexit)|errexit|pipefail)\b|\b(?:ba|da|z|k)?sh\s+-[A-Za-z]*e/.test(plain) && !LEAVES_EARLY.test(plain);
}

/** True when `command` ended with exit 1 from a predicate program and nothing else can explain the status. */
export function isPredicateExit(command: string, result: Record<string, unknown>, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === "win32" || !quietExitOne(result) || !statusReadable(command)) return false;
  const program = decidingProgram(command);
  return program !== undefined && PREDICATES.has(program);
}

// Narrow cases that are also safe under PowerShell, where the last native program sets the status (2026-12-30 / VP-00.3 B1).
const GIT_VALUE = "(?:\"[^\"]*\"|'[^']*'|[^\\s\"'<>&-][^\\s\"'<>&]*)";
/** Reading one key only: a second value would be a write, a redirect could hide the error text. */
const GIT_CONFIG_READ = new RegExp(`^\\s*git(?:\\s+-C\\s+${GIT_VALUE})?\\s+config(?:\\s+--(?:global|local|system|worktree|show-origin|show-scope|get|get-all|get-regexp))*\\s+${GIT_VALUE}\\s*$`);
const SSH_COMMAND = /^\s*ssh\s[^"']*?\s(["'])((?:(?!\1)[\s\S])*)\1(?:\s+2>&1)?\s*$/;
const SSH_BASH_TAIL = String.raw`\s*\|\s*ssh\s+[^;|&\r\n]*?\s+(?:"(?:tr\s+-d\s+'\\r'\s*\|\s*)?bash\s+-s"|'(?:tr\s+-d\s+"\\r"\s*\|\s*)?bash\s+-s'|bash\s+-s)(?:[ \t]+2>&1)?\s*$`;
const SSH_HERE_SCRIPT = new RegExp(String.raw`^\s*(?:\$(\w+)[ \t]*=[ \t]*)?@'\r?\n([\s\S]*?)\r?\n'@(?:(?:[ \t]*;[ \t]*|\r?\n)[ \t]*\$(\w+))?` + SSH_BASH_TAIL);
const SSH_SINGLE_SCRIPT = new RegExp(String.raw`^\s*(?:\$(\w+)[ \t]*=[ \t]*'((?:[^']|'')*)'[ \t]*(?:;|\r?\n)[ \t]*\$(\w+)|'((?:[^']|'')*)')` + SSH_BASH_TAIL);
const COMPOUND_KEYWORDS = new Set(["if", "then", "elif", "else", "fi", "for", "while", "until", "do", "done", "case", "esac", "select"]);
const SHELL_DIAGNOSTIC = /(?:^|\n)\s*(?:(?:ba|da|z|k)?sh:\s|ssh:\s|syntax error\b|unexpected (?:EOF|token)\b)/i;
const ECHO_LITERAL = /^\s*echo\s+(?:"([^"`$\\]+)"|'([^']+)')\s*$/;
const PRINTED_ZERO = /(?:^|\n)(?:\S*:)?0\s*$/;

/** Extracts the bash body when the entire PowerShell command pipes one literal script into `ssh ... bash -s`. */
function literalSshScript(command: string): string | undefined {
  const here = SSH_HERE_SCRIPT.exec(command);
  if (here) {
    const [, assigned, body = "", used] = here;
    return assigned === used && !/(?:^|\r?\n)'@(?:\r?\n|$)/.test(body) ? body : undefined;
  }
  const single = SSH_SINGLE_SCRIPT.exec(command);
  if (!single) return undefined;
  const [, assigned, assignedBody, used, inlineBody] = single;
  return assigned === used ? (assignedBody ?? inlineBody ?? "").replace(/''/g, "'") : undefined;
}

/** The segmenter knows no comments, so `npm test # ; grep -c x` must not be read as ending in grep. */
function hasTrailingComment(command: string): boolean {
  return /(?:^|\s)#/.test(command.replace(/^\s*#.*$/gm, "").replace(/'[^']*'|"[^"]*"/g, "''"));
}

/** Text of the statement that decides the status, or undefined when it cannot be told. */
function decidingSegment(command: string): string | undefined {
  if (!statusReadable(command) || hasTrailingComment(command)) return undefined;
  const segments = topLevelSegments(command)?.filter(segment => segment.text.trim() !== "");
  const last = segments?.at(-1);
  if (!segments || !last || CONTINUES.has(last.separator)) return undefined;
  return lastDecides(segments) ? last.text : undefined;
}

function isGrepCount(segment: string | undefined): boolean {
  if (segment === undefined || !["grep", "egrep", "fgrep"].includes(programOf(segment) ?? "")) return false;
  return /\s(?:-[A-Za-z]*c[A-Za-z]*|--count)(?=\s|$)/.test(segment);
}

function echoMarker(segmentText: string): string | undefined {
  const match = ECHO_LITERAL.exec(segmentText);
  const text = match?.[1] ?? match?.[2];
  return text !== undefined && text.trim() !== "" ? text : undefined;
}

function isQuietLs(segmentText: string): boolean {
  if (programOf(segmentText) !== "ls" || !/(?:^|\s)2>\s*\/dev\/null(?:\s|$)/.test(segmentText)) return false;
  return !/[<>]/.test(segmentText.replace(/(?:^|\s)2>\s*\/dev\/null(?=\s|$)/g, " "));
}

function cleanScriptResult(result: Record<string, unknown>, code: number): string | undefined {
  if (result.exitCode !== code || result.timedOut === true || result.cancelled === true || result.truncated === true) return undefined;
  if (typeof result.stderr === "string" && result.stderr.trim() !== "") return undefined;
  return typeof result.stdout === "string" && !SHELL_DIAGNOSTIC.test(result.stdout) ? result.stdout : undefined;
}

function scriptNoSetEOrTrap(body: string): boolean {
  const plain = body.replace(/^\s*#.*$/gm, "");
  return !/\b(?:set\s+(?:-[A-Za-z]*e|-o\s+errexit)|errexit|pipefail|trap)\b|\b(?:ba|da|z|k)?sh\s+-[A-Za-z]*e/.test(plain);
}

function stripTrailingEmpty(raw: readonly Segment[]): readonly Segment[] {
  const tail = raw.at(-1);
  return tail?.text.trim() === "" && tail.separator === "" ? raw.slice(0, -1) : raw;
}

function validLineSegments(raw: readonly Segment[] | undefined): readonly Segment[] | undefined {
  if (!raw) return undefined;
  const trimmed = stripTrailingEmpty(raw);
  if (trimmed.length < 2 || trimmed.some(seg => seg.text.trim() === "")) return undefined;
  return CONTINUES.has(trimmed.at(-1)!.separator) ? undefined : trimmed;
}

function lastScriptLineSegments(body: string): readonly Segment[] | undefined {
  const lines = body.split(/\r?\n/).filter(line => line.trim() !== "" && !/^\s*#/.test(line));
  const lastLine = lines.at(-1), prevLine = lines.at(-2);
  if (!lastLine || hasTrailingComment(lastLine)) return undefined;
  if (prevLine !== undefined && /(?:\\|&&|\|\||\|)\s*$/.test(prevLine)) return undefined;
  return validLineSegments(topLevelSegments(lastLine));
}

function canCarryMarker(segments: readonly Segment[], index: number): boolean {
  return segments[index]!.separator === ";" && (index === 0 || segments[index - 1]!.separator !== "|");
}

function lastMarkerIndex(segments: readonly Segment[]): { index: number; marker: string } | undefined {
  let found: { index: number; marker: string } | undefined;
  for (let i = 0; i < segments.length - 1; i++) {
    if (!canCarryMarker(segments, i)) continue;
    const marker = echoMarker(segments[i]!.text);
    if (marker !== undefined) found = { index: i, marker };
  }
  return found;
}

function safeAfterMarker(segments: readonly Segment[], afterIndex: number): boolean {
  for (let i = afterIndex; i < segments.length; i++) {
    const text = segments[i]!.text;
    if (LEAVES_EARLY.test(text) || COMPOUND_KEYWORDS.has(programOf(text) ?? "")) return false;
  }
  return true;
}

function outputAfterMarker(stdout: string, marker: string): string | undefined {
  const lines = stdout.replace(/\r\n/g, "\n").split("\n");
  const pos = lines.lastIndexOf(marker);
  return pos < 0 ? undefined : lines.slice(pos + 1).join("\n");
}

function sshTailVerdict(code: number, segments: readonly Segment[], markerIndex: number, tailOut: string): string | undefined {
  const last = segments.at(-1)!;
  if (code === 2) return segments.at(-2)!.separator === ";" && isQuietLs(last.text) ? SSH_LS_MISSING_NOTE : undefined;
  return lastDecides(segments.slice(markerIndex + 1)) && isGrepCount(last.text) && PRINTED_ZERO.test(tailOut) ? GREP_ZERO_NOTE : undefined;
}

function markedLineAndOutput(body: string, stdout: string) {
  const segments = lastScriptLineSegments(body);
  const hit = segments ? lastMarkerIndex(segments) : undefined;
  if (!segments || !hit || !safeAfterMarker(segments, hit.index + 1)) return undefined;
  const tailOut = outputAfterMarker(stdout, hit.marker);
  return tailOut === undefined ? undefined : { segments, markerIndex: hit.index, tailOut };
}

function sshMarkedTailNote(command: string, result: Record<string, unknown>): string | undefined {
  const code = result.exitCode === 1 || result.exitCode === 2 ? result.exitCode : 0;
  const stdout = code ? cleanScriptResult(result, code) : undefined;
  const body = stdout === undefined ? undefined : literalSshScript(command);
  if (body === undefined || !scriptNoSetEOrTrap(body)) return undefined;
  const marked = markedLineAndOutput(body, stdout!);
  return marked ? sshTailVerdict(code, marked.segments, marked.markerIndex, marked.tailOut) : undefined;
}

function simpleSshGrepZero(body: string, stdout: string): boolean {
  const lines = body.split(/\r?\n/).filter(line => line.trim() !== "" && !/^\s*#/.test(line));
  if (lines.at(-1)?.includes(";") || !isGrepCount(decidingSegment(body))) return false;
  const markers = lines.slice(0, -1).map(echoMarker).filter((m): m is string => m !== undefined);
  const outLines = stdout.replace(/\r\n/g, "\n").split("\n");
  return markers.every(m => outLines.includes(m));
}

/** The command ends in `grep -c` locally, as a single ssh command, or as a simple multi-line ssh script without `;` on the last line. */
function endsInGrepCount(command: string, stdout: string): boolean {
  const body = literalSshScript(command);
  if (body !== undefined) return simpleSshGrepZero(body, stdout);
  const segment = decidingSegment(command);
  const remote = segment === undefined ? null : SSH_COMMAND.exec(segment);
  return isGrepCount(remote ? decidingSegment(remote[2]!) : segment);
}

/** Under PowerShell a backslash is literal, but the segmenter would read `\;` as an escaped separator. */
function misreadsBackslash(command: string, platform: NodeJS.Platform): boolean {
  return platform === "win32" && literalSshScript(command) === undefined && /\\[;|&"'\r\n#]/.test(command);
}

function localExitOneNote(command: string, result: Record<string, unknown>, platform: NodeJS.Platform): string | undefined {
  if (!quietExitOne(result) || misreadsBackslash(command, platform)) return undefined;
  const stdout = typeof result.stdout === "string" ? result.stdout : "";
  if (PRINTED_ZERO.test(stdout) && endsInGrepCount(command, stdout)) return GREP_ZERO_NOTE;
  const segment = decidingSegment(command);
  return segment !== undefined && GIT_CONFIG_READ.test(segment) ? GIT_CONFIG_UNSET_NOTE : undefined;
}

/** The note for an exit 1 (or exit 2 of a marked trailing `ls ... 2>/dev/null` over ssh) that is a normal answer. */
export function benignExitNote(command: string, result: Record<string, unknown>, platform: NodeJS.Platform = process.platform): string | undefined {
  if (isPredicateExit(command, result, platform)) return PREDICATE_EXIT_NOTE;
  return sshMarkedTailNote(command, result) ?? localExitOneNote(command, result, platform);
}

export const GREP_ZERO_NOTE = "grep -c counted 0 matches and exits 1 for that; it is a normal result, not a failure.";
export const GIT_CONFIG_UNSET_NOTE = "git config exits 1 when the key is not set; it is a normal result, not a failure.";
export const SSH_LS_MISSING_NOTE = "ls exited 2 because the checked path does not exist; at the marked end of an ssh inspection script it is a normal result, not a failure.";

export const PREDICATE_EXIT_NOTE = "Exit 1 from grep/diff/test means no match, files differ or condition false; it is a normal result, not a failure.";
