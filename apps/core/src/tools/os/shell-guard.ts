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
  if (/@['"]\s*$/m.test(command) || /^\s*['"]@/m.test(command)) return undefined;
  let quote: "'" | '"' | null = null, depth = 0, start = 0;
  const parts: string[] = [];
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!, prev = i > 0 ? command[i - 1]! : "";
    const nextQuote = advanceQuote(ch, prev, quote);
    if (nextQuote !== quote) { quote = nextQuote; continue; }
    if (quote !== null) continue;
    if (ch === "(" || ch === "{" || ch === "[") depth++;
    else if (ch === ")" || ch === "}" || ch === "]") depth = Math.max(0, depth - 1);
    const pair = command.slice(i, i + 2);
    if (pair === "||") return undefined;
    if (pair === "&&") {
      if (depth !== 0) return undefined;
      parts.push(command.slice(start, i)); start = i + 2; i++;
    }
  }
  parts.push(command.slice(start));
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

/** Rejects common shell syntax mistakes immediately with a concrete repair hint instead of wasting a process call. */
export function findShellPitfall(platform: string, defaultShell: string, command: string): ShellPitfall | undefined {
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
