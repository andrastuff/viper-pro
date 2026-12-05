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
  { windows: true, matches: (stderr, command) => /\bssh(\.exe)?\b/i.test(command)
      && /bash: -c: line \d+: (syntax error near unexpected token|unexpected EOF while looking for matching)/.test(stderr),
    hint: "Quoting broke on the way PowerShell -> ssh -> remote bash. Send the remote script on stdin instead of as one quoted argument: $s = @'<script>'@; $s | ssh <host> 'bash -s' (or use the ssh-remote-exec skill)." },
  { windows: false, matches: stderr => /\b(ipconfig|Get-Process)\b[^\r\n]*(not found|command not found)/i.test(stderr),
    hint: "This is a POSIX shell. Use the platform-appropriate diagnostic tool or check executable availability." },
];

const MISSING_PATH_RES = [
  /Cannot find module '([^']+)'/,
  /ENOENT: no such file or directory, (?:open|stat|lstat|scandir) '([^']+)'/,
  /can't open file '([^']+)'/,
];

/** Candidates for a path that failed because the command ran in another directory: drop 1-2 middle segments. */
function pathCandidates(path: string): string[] {
  const sep = path.includes("\\") ? "\\" : "/";
  const parts = path.split(/[\\/]/);
  const out: string[] = [];
  for (let k = 1; k <= 2; k++) {
    for (let i = 1; i + k < parts.length; i++) out.push([...parts.slice(0, i), ...parts.slice(i + k)].join(sep));
  }
  return out;
}

/**
 * A script/data path that does not exist, usually because the shell's working directory differs from where the
 * file lives (2026-12-05: 5 failures ran `node output/x.mjs` from apps/core while the file sat in the workspace root).
 */
export function missingPathHint(text: string, exists: (path: string) => boolean): string | undefined {
  const path = MISSING_PATH_RES.map(re => re.exec(text)?.[1]).find(Boolean);
  if (!path) return undefined;
  const found = pathCandidates(path).find(candidate => exists(candidate));
  const base = `Path '${path}' does not exist: relative paths resolve against the command's working directory (cwd).`;
  return found ? `${base} The file exists at '${found}': use that absolute path or set cwd.` : `${base} Check the location with os_directory_list or pass an absolute path / cwd.`;
}

export function timeoutHint(timedOut: boolean): string | undefined {
  return timedOut ? "The command hit its timeout. For long scans, builds or polling use job_start + job_status(waitMs) instead of a longer shell timeout; split sequential network probes or bound them with per-call timeouts." : undefined;
}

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
