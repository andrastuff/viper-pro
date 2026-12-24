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

/** True when `command` ended with exit 1 from a predicate program and nothing else can explain the status. */
export function isPredicateExit(command: string, result: Record<string, unknown>, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === "win32" || !quietExitOne(result)) return false;
  // set -e / -o errexit / pipefail, or a shell started with -e: an earlier silent failure can be the exit 1.
  if (/\b(?:set\s+-[a-z]*e|errexit|pipefail)\b|\b(?:ba|da|z|k)?sh\s+-[a-z]*e/.test(command)) return false;
  if (LEAVES_EARLY.test(command)) return false;
  const program = decidingProgram(command);
  return program !== undefined && PREDICATES.has(program);
}

export const PREDICATE_EXIT_NOTE = "Exit 1 from grep/diff/test means no match, files differ or condition false; it is a normal result, not a failure.";
