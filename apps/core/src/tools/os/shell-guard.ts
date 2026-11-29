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

/**
 * Splits a command on top-level `&&` only (outside quotes and (), {}, [] groups). Returns undefined when the command
 * also uses `||`, a here-string, or puts `&&` inside a group: those keep the explicit rejection instead of a guess.
 */
export function splitTopLevelAndChain(command: string): string[] | undefined {
  if (hasHereString(command)) return undefined;
  let quote: "'" | '"' | null = null, depth = 0, start = 0;
  const parts: string[] = [];
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    const nextQuote = advanceQuote(ch, i > 0 ? command[i - 1]! : "", quote);
    if (nextQuote !== quote) { quote = nextQuote; continue; }
    if (quote !== null) continue;
    depth = bracketDepth(ch, depth);
    const pair = command.slice(i, i + 2);
    if (pair === "||") return undefined;
    if (pair === "&&") {
      if (depth !== 0) return undefined;
      parts.push(command.slice(start, i)); start = i + 2; i++;
    }
  }
  parts.push(command.slice(start));
  return nonEmptyChain(parts);
}

const hasHereString = (command: string) => /@['"]\s*$/m.test(command) || /^\s*['"]@/m.test(command);
const bracketDepth = (ch: string, depth: number) => (ch === "(" || ch === "{" || ch === "[" ? depth + 1 : ch === ")" || ch === "}" || ch === "]" ? Math.max(0, depth - 1) : depth);
/** A chain needs at least two parts and none may be empty (`a && && b`, a trailing `&&`). */
function nonEmptyChain(parts: readonly string[]): string[] | undefined {
  const trimmed = parts.map(part => part.trim());
  return trimmed.length > 1 && trimmed.every(Boolean) ? trimmed : undefined;
}

/**
 * Windows PowerShell 5.1 rejects `a && b` at parse time. A plain top-level `&&` chain is rewritten to the equivalent
 * stop-on-failure form so the call is not wasted; anything ambiguous still gets the explicit rejection below.
 */
export function rewritePowerShellAndChain(platform: string, defaultShell: string, command: string): string | undefined {
  if (platform !== "win32" || !defaultShell.toLowerCase().endsWith("powershell.exe")) return undefined;
  const parts = splitTopLevelAndChain(command);
  if (!parts) return undefined;
  const guard = "if (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }";
  return parts.join(`\n${guard}\n`);
}

const RECURSIVE_LIST_RE = /\b(?:Get-ChildItem|gci)\b[^\n;|&]*\s-Recurse\b/i;
const PYTHON_INLINE_RE = /\bpython(?:3)?(?:\.exe)?\s+-c\b/i;
const PYTHON_DUMP_RE = /\bopen\s*\([\s\S]*(?:\.read\s*\(|sys\.stdout\.write\s*\()/i;
const PYTHON_WRITE_OR_TEST_RE = /\b(?:write_text\s*\(|json\.dump|pytest|unittest|assert)\b|open\s*\([^)]*,\s*['"][wax]/i;
const STANDALONE_READ_RE = /^(?:(?:cd|Set-Location|sl)\s+[^;\n]+;\s*)*(?:Get-Content|gc|cat|type|head|tail)\s+[^|>;\n]+$/i;

/** Detects shell commands used as a read/listing bypass instead of structured file/grep tools. */
export function findShellReadBypass(command: string): ShellPitfall | undefined {
  const trimmed = command.trim();
  if (RECURSIVE_LIST_RE.test(trimmed)) {
    return {
      stderr: "Recursive directory listing via shell (Get-ChildItem -Recurse) is blocked to prevent context flooding.",
      suggestion: "Use os_directory_list, os_grep, or os_repo_map instead.",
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
