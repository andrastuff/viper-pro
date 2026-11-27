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
