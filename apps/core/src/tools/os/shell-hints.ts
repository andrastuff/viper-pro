/** Only recognize specific missing-command failures; never execute a suggested command. */
interface HintRule { readonly windows: boolean; readonly matches: (stderr: string, command: string) => boolean; readonly hint: string }

const RULES: readonly HintRule[] = [
  { windows: true, matches: (stderr, command) => nestedPowerShell(command, stderr),
    hint: "The command starts a nested powershell -Command \"...\": the outer PowerShell expands $variables inside the double quotes before the inner one runs. Commands already run in PowerShell, so drop the powershell -Command wrapper (or use single quotes / write a .ps1 file and use -File)." },
  { windows: true, matches: stderr => /\bgrep\b[^\r\n]*(not recognized|not found|is not recognized)|\bgrep\b[^\r\n]*not recognized as the name/i.test(stderr),
    hint: "PowerShell does not provide grep by default. Consider os_grep or Select-String; inspect the command before retrying." },
  { windows: true, matches: stderr => /\b(head|tail|wc)\b[^\r\n]*(not recognized|not found|is not recognized)/i.test(stderr),
    hint: "PowerShell does not provide GNU head/tail/wc by default. Use os_file_read (with startLine/endLine) or Select-Object -First / -Last / Measure-Object." },
  { windows: true, matches: stderr => /\bexport\b[^\r\n]*(not recognized|not found)/i.test(stderr),
    hint: "PowerShell uses $env:NAME = 'value' for environment variables; avoid printing secrets." },
  { windows: false, matches: stderr => /\b(ipconfig|Get-Process)\b[^\r\n]*(not found|command not found)/i.test(stderr),
    hint: "This is a POSIX shell. Use the platform-appropriate diagnostic tool or check executable availability." },
];

export function shellHint(platform: NodeJS.Platform, exitCode: number, stderr: string, command = "") {
  if (exitCode === 0) return undefined;
  const windows = platform === "win32";
  return RULES.find(rule => rule.windows === windows && rule.matches(stderr, command))?.hint;
}
/** Nested `powershell -Command "... $x ..."` plus the parser errors that this mistake produces. */
function nestedPowerShell(command: string, stderr: string) {
  if (!/\b(powershell|pwsh)(\.exe)?\b[^\r\n]*-c(ommand)?\s+"[^"]*\$/i.test(command)) return false;
  return /empty pipe element|ParserError|Unexpected token|Missing expression|is not recognized/i.test(stderr);
}
