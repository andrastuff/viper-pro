const ALLOWED = new Set(["PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "HOME", "USERPROFILE",
  "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "PSMODULEPATH",
  "LANG", "LC_ALL", "TERM", "SHELL", "NUMBER_OF_PROCESSORS", "NO_COLOR", "VIPER_GODOT_EXECUTABLE"]);
/** Child tools do not inherit provider keys, database credentials or arbitrary host variables. */
export function shellEnvironment(extra: Readonly<Record<string, string>> = {}) {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => ALLOWED.has(key.toUpperCase()))),
    PYTHONIOENCODING: "utf-8", ...extra };
}
