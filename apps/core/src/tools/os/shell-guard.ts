/**
 * Pre-flight guard for known non-portable shell syntax pitfalls before spawning a subshell.
 */
export interface ShellPitfall {
  readonly stderr: string;
  readonly suggestion: string;
}

function advanceQuote(ch: string, prev: string, quote: "'" | '"' | null): "'" | '"' | null {
  if (quote === "'") return ch === "'" ? null : "'";
  if (quote === '"') return ch === '"' && prev !== "`" ? null : '"';
  if (ch === "'" || ch === '"') return ch;
  return null;
}

/** Detects unquoted `&&` or `||` separators which Windows PowerShell 5.1 rejects at parse time. */
export function hasUnquotedPosixChain(command: string): boolean {
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length - 1; i++) {
    const ch = command[i]!;
    const prev = i > 0 ? command[i - 1]! : "";
    const nextQuote = advanceQuote(ch, prev, quote);
    if (nextQuote !== quote) { quote = nextQuote; continue; }
    if (quote !== null) continue;
    const pair = command.slice(i, i + 2);
    if (pair === "&&" || pair === "||") return true;
  }
  return false;
}

function hasHereString(command: string): boolean {
  return /@['"]\s*$/m.test(command) || /^\s*['"]@/m.test(command);
}

function updateGroupDepth(ch: string, depth: number): number {
  if (ch === "(" || ch === "{" || ch === "[") return depth + 1;
  if (ch === ")" || ch === "}" || ch === "]") return Math.max(0, depth - 1);
  return depth;
}

function findTopLevelAndIndices(command: string): number[] | undefined {
  let quote: "'" | '"' | null = null, depth = 0;
  const indices: number[] = [];
  for (let i = 0; i < command.length; i++) {
    const nextQuote = advanceQuote(command[i]!, i > 0 ? command[i - 1]! : "", quote);
    if (nextQuote !== quote) { quote = nextQuote; continue; }
    if (quote !== null) continue;
    depth = updateGroupDepth(command[i]!, depth);
    const pair = command.slice(i, i + 2);
    if (pair === "||") return undefined;
    if (pair === "&&") {
      if (depth !== 0) return undefined;
      indices.push(i);
      i++;
    }
  }
  return indices;
}

/**
 * Splits a command on top-level `&&` only (outside quotes and (), {}, [] groups). Returns undefined when the command
 * also uses `||`, a here-string, or puts `&&` inside a group: those keep the explicit rejection instead of a guess.
 */
export function splitTopLevelAndChain(command: string): string[] | undefined {
  if (hasHereString(command)) return undefined;
  const indices = findTopLevelAndIndices(command);
  if (!indices || indices.length === 0) return undefined;
  const parts: string[] = [];
  let start = 0;
  for (const idx of indices) {
    parts.push(command.slice(start, idx));
    start = idx + 2;
  }
  parts.push(command.slice(start));
  const trimmed = parts.map(part => part.trim());
  return trimmed.every(Boolean) ? trimmed : undefined;
}

/**
 * Windows PowerShell 5.1 rejects `a && b` at parse time. A plain top-level `&&` chain is rewritten to the equivalent
 * stop-on-failure form so the call is not wasted; anything ambiguous still gets the explicit rejection below.
 */
export function rewritePowerShellAndChain(platform: string, defaultShell: string, command: string): string | undefined {
  if (platform !== "win32" || !defaultShell.toLowerCase().endsWith("powershell.exe")) return undefined;
  const parts = splitTopLevelAndChain(command);
  if (!parts) return undefined;
  return parts.map(part => `${CHAIN_BEFORE}\n${part}\n${CHAIN_AFTER}`).join("\n");
}

/**
 * Stop-on-failure between `&&` parts. `$?` is NOT used for native commands: under the wrapper's `2>&1`, PS 5.1 turns
 * native stderr into NativeCommandError records and sets `$?` false even on exit 0 (review 2026-11-30: `git fetch &&
 * git status` stopped after fetch's progress output). A part fails when a native command exits non-zero (the exit code
 * is reset first, so a stale one cannot leak) or when it added a non-native error record (a failing cmdlet).
 */
const CHAIN_BEFORE = "$viperErrorBase = $Error.Count; $global:LASTEXITCODE = 0";
const CHAIN_AFTER = "if ($LASTEXITCODE) { exit $LASTEXITCODE }\n"
  + "if ($Error.Count -gt $viperErrorBase -and @($Error[0..($Error.Count - $viperErrorBase - 1)] | "
  + "Where-Object { $_ -is [System.Management.Automation.ErrorRecord] -and $_.FullyQualifiedErrorId -notlike 'NativeCommandError*' }).Count -gt 0) { exit 1 }";

// `ls`/`dir` count only as the command itself, so `Remove-Item dir -Recurse` (a folder named dir) is not a listing.
const RECURSIVE_LIST_RE = /(?:\b(?:Get-ChildItem|gci)\b|(?:^|[;&|(]\s*)(?:ls|dir)\b)[^\n;|&]*\s-Recurse\b/i;
/** Output is bounded when depth is shallow, or the listing is piped into a counter or a small head/tail. */
const BOUNDED_DEPTH_RE = /\s-Depth\s+([0-3])\b/i;
const BOUNDED_PIPE_RE = /\|\s*(?:(?:Select-Object|select)\s+(?:-First|-Last)\s+(\d+)\b|(?:Measure-Object|measure)\b)/i;
const MAX_BOUNDED_LINES = 200;

function isBoundedRecursiveList(command: string): boolean {
  if (BOUNDED_DEPTH_RE.test(command)) return true;
  const pipe = BOUNDED_PIPE_RE.exec(command);
  if (!pipe) return false;
  return pipe[1] === undefined || Number(pipe[1]) <= MAX_BOUNDED_LINES;
}
const PYTHON_INLINE_RE = /\bpython(?:3)?(?:\.exe)?\s+-c\b/i;
const PYTHON_DUMP_RE = /\bopen\s*\([\s\S]*(?:\.read\s*\(|sys\.stdout\.write\s*\()/i;
const PYTHON_WRITE_OR_TEST_RE = /\b(?:write_text\s*\(|json\.dump|pytest|unittest|assert)\b|open\s*\([^)]*,\s*['"][wax]/i;
const STANDALONE_READ_RE = /^(?:(?:cd|Set-Location|sl)\s+[^;\n]+;\s*)*(?:Get-Content|gc|cat|type|head|tail)\s+[^|>;\n]+$/i;

const HERE_STRING_RE = /@(['"])\r?\n[\s\S]*?\r?\n\1@/g;

/**
 * Blanks here-string bodies and quoted string contents so text that merely mentions a listing (a Python label, a
 * commit message, a Write-Output note) is not mistaken for one (2026-12-05: 11 of 72 unclassified shell failures were
 * guard blocks, at least one on a label inside a here-string). Double-quoted strings with a `$(...)` subexpression
 * are kept, since PowerShell runs that code.
 */
export function maskQuotedText(command: string): string {
  const source = command.replace(HERE_STRING_RE, "@''@");
  let out = "", quote: "'" | '"' | null = null, start = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    const next = advanceQuote(ch, i > 0 ? source[i - 1]! : "", quote);
    if (next === quote) { if (quote === null) out += ch; continue; }
    if (quote === null) { out += ch; start = i + 1; quote = next; continue; }
    const body = source.slice(start, i);
    out += (quote === '"' && body.includes("$(") ? body : "") + ch;
    quote = next;
  }
  return quote === null ? out : out + source.slice(start);
}

/** Detects shell commands used as a read/listing bypass instead of structured file/grep tools. */
export function findShellReadBypass(command: string): ShellPitfall | undefined {
  const trimmed = command.trim();
  const code = maskQuotedText(trimmed);
  if (RECURSIVE_LIST_RE.test(code) && !isBoundedRecursiveList(code)) {
    return {
      stderr: "Unbounded recursive directory listing via shell (Get-ChildItem -Recurse) is blocked to prevent context flooding.",
      suggestion: "Use os_grep (filePattern '*.ts'), os_directory_list or os_repo_map; or bound the shell output with '-Depth 0..3', '| Select-Object -First N' (N <= 200) or '| Measure-Object'.",
    };
  }
  if (PYTHON_INLINE_RE.test(trimmed) && PYTHON_DUMP_RE.test(trimmed) && !PYTHON_WRITE_OR_TEST_RE.test(trimmed)) {
    return {
      stderr: "Dumping file contents via 'python -c' in shell is blocked.",
      suggestion: "Use os_file_read (with startLine/endLine or maxBytes) instead of reading files via python -c.",
    };
  }
  if (STANDALONE_READ_RE.test(trimmed)) {
    return {
      stderr: "Reading files directly via shell dump command is blocked.",
      suggestion: "Use os_file_read (with startLine/endLine or maxBytes) for bounded, structured output.",
    };
  }
  return undefined;
}

/** Programs whose run makes a trailing `&& cat result` worth keeping: refusing the chain costs a second build plus a read. */
const RUNS_PROGRAM_RE = /^(?:npm|pnpm|yarn|npx|node|tsc|python3?|pytest|make|cargo|go|php|composer)\s+\S/;

/**
 * The read/listing guard on the whole command and on each `&&` part. A bare read after a build or program run is let
 * through (2026-12-23: `npm run build && cat dist/bundle.json`); its output is bounded by the shell result limit.
 */
export function findChainReadBypass(command: string): ShellPitfall | undefined {
  const whole = findShellReadBypass(command);
  if (whole) return whole;
  let ranProgram = false;
  for (const part of splitTopLevelAndChain(command) ?? []) {
    const bypass = findShellReadBypass(part);
    if (bypass && !(ranProgram && STANDALONE_READ_RE.test(part))) return bypass;
    ranProgram ||= RUNS_PROGRAM_RE.test(part);
  }
  return undefined;
}

/** Rejects common shell syntax mistakes and read-bypass patterns immediately with a concrete repair hint. */
export function findShellPitfall(platform: string, defaultShell: string, command: string): ShellPitfall | undefined {
  const bypass = findShellReadBypass(command);
  if (bypass) return bypass;
  if (platform !== "win32") return undefined;
  const shellName = defaultShell.toLowerCase();
  if (shellName.endsWith("powershell.exe") && hasUnquotedPosixChain(command)) {
    return {
      stderr: "Windows PowerShell 5.1 (powershell.exe) does not support '&&' or '||' statement separators.",
      suggestion: "Replace '&&' with '; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; ' or use ';' between independent commands.",
    };
  }
  return undefined;
}
