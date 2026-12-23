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

/** Quote-aware split on top-level `;`, newline, `|`, `&&`, `||`; returns undefined when an ambiguous construct is present. */
function topLevelSegments(command: string): Segment[] | undefined {
  const segments: Segment[] = [];
  let current = ""; let quote = ""; let depth = 0;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) { current += ch; if (ch === "\\" && quote === "\"") { current += command[++i] ?? ""; } else if (ch === quote) quote = ""; continue; }
    if (ch === "\\") { current += ch + (command[++i] ?? ""); continue; }
    if (ch === "'" || ch === "\"") { quote = ch; current += ch; continue; }
    if (ch === "`") return undefined;
    if (ch === "$" && command[i + 1] === "(") return undefined;
    if (ch === "(" || ch === "{") { depth++; return undefined; }
    if (ch === "<" && command[i + 1] === "<") return undefined;
    if ((ch === "&" || ch === "|") && command[i + 1] === ch) { segments.push({ text: current, separator: ch + ch }); current = ""; i++; continue; }
    // A newline right after `&&`, `||` or `|` continues the statement; treating it as an end would hide the operator.
    if (ch === "\n" && current.trim() === "" && CONTINUES.has(segments.at(-1)?.separator ?? "")) continue;
    if (ch === ";" || ch === "\n" || ch === "|") { segments.push({ text: current, separator: ch }); current = ""; continue; }
    current += ch;
  }
  if (quote || depth !== 0) return undefined;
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

/** True when `command` ended with exit 1 from a predicate program and nothing else can explain the status. */
export function isPredicateExit(command: string, result: Record<string, unknown>, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === "win32" || result.exitCode !== 1) return false;
  if (result.timedOut === true || result.cancelled === true || result.truncated === true) return false;
  if (typeof result.stderr === "string" && result.stderr.trim() !== "") return false;
  // set -e / -o errexit / pipefail, or a shell started with -e: an earlier silent failure can be the exit 1.
  if (/\b(?:set\s+-[a-z]*e|errexit|pipefail)\b|\b(?:ba|da|z|k)?sh\s+-[a-z]*e/.test(command)) return false;
  if (LEAVES_EARLY.test(command)) return false;
  const segments = topLevelSegments(command)?.filter(segment => segment.text.trim() !== "");
  const last = segments?.at(-1);
  if (!segments || !last || CONTINUES.has(last.separator)) return false;
  for (let i = segments.length - 2; i >= 0 && CONTINUES.has(segments[i]!.separator); i--) {
    const { text, separator } = segments[i]!;
    if (separator === "||" || (separator === "&&" && !PLAIN_CD.test(text))) return false;
  }
  const program = programOf(last.text);
  return program !== undefined && PREDICATES.has(program);
}

export const PREDICATE_EXIT_NOTE = "Exit 1 from grep/diff/test means no match, files differ or condition false; it is a normal result, not a failure.";
