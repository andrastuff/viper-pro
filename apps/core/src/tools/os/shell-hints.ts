/** Only recognize specific missing-command failures; never execute a suggested command. */
export function shellHint(platform: NodeJS.Platform, exitCode: number, stderr: string) {
  if (exitCode === 0) return undefined;
  if (platform === "win32" && /\bgrep\b[^\r\n]*(not recognized|not found|is not recognized)|\bgrep\b[^\r\n]*not recognized as the name/i.test(stderr))
    return "PowerShell does not provide grep by default. Consider os_grep or Select-String; inspect the command before retrying.";
  if (platform === "win32" && /\bexport\b[^\r\n]*(not recognized|not found)/i.test(stderr))
    return "PowerShell uses $env:NAME = 'value' for environment variables; avoid printing secrets.";
  if (platform !== "win32" && /\b(ipconfig|Get-Process)\b[^\r\n]*(not found|command not found)/i.test(stderr))
    return "This is a POSIX shell. Use the platform-appropriate diagnostic tool or check executable availability.";
  return undefined;
}
