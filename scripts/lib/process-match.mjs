// Which processes belong to Viper Pro's own apps (scripts/service.mjs). Plain Node, no dependencies.
//
// The check is anchored, not a substring search: the command line must run node AND name an entry point inside THIS
// installation. Before, `viper stop` accepted any process whose command line merely contained "next" (the UI) or
// `dist/main.js` (core), so an unrelated Next.js or NestJS app listening on :3100/:4400 could be killed.
/** The path of `app`'s entry point, relative to the repository root (forward slashes). */
const ENTRIES = {
  core: [/^apps\/core\/src\/main\.ts$/, /^apps\/core\/dist\/main\.js$/],
  ui: [/^apps\/ui\/scripts\/next\.mjs$/, /^apps\/ui\/node_modules\/next\//, /^\.viper\/releases\/ui-\d+\/server\.js$/],
};

/** Arguments of a command line, honouring "quoted paths with spaces". */
function tokens(commandLine) {
  const found = [];
  for (const match of commandLine.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) found.push(match[1] ?? match[2] ?? match[3]);
  return found;
}

/** A command line is written by cmd.exe on Windows and by `ps` elsewhere: compare one way. */
const normalize = (value) => value.replace(/\\/g, "/");

// BSD ps flattens argv, so a path with spaces may be printed without quotes.
function stripArgument(line, value) {
  for (const literal of [value, `"${value}"`, `'${value}'`]) {
    if (line === literal) return "";
    if (line.startsWith(`${literal} `)) return line.slice(literal.length).trimStart();
  }
  return undefined;
}

function unixNodeArgs(line, execPath) {
  return stripArgument(line.trim(), execPath) ?? stripArgument(line.trim(), "node");
}

function matchesUnixCore(root, line, execPath) {
  const args = unixNodeArgs(line, execPath);
  if (args === undefined) return false;
  return stripArgument(args, `${root}/apps/core/dist/main.js`) === ""
    || stripArgument(args, `--env-file-if-exists=../../.env --import tsx ${root}/apps/core/src/main.ts`) === "";
}

function matchesUnixUiLauncher(root, line, execPath) {
  const args = unixNodeArgs(line, execPath);
  if (args === undefined) return false;
  const next = stripArgument(args, `${root}/apps/ui/node_modules/next/dist/bin/next`);
  if (next !== undefined && stripArgument(next, "dev") !== undefined) return true;
  const release = stripArgument(args, `${root}/scripts/lib/ui-production.mjs`);
  const releasePath = release?.replace(/^['"]|['"]$/g, "");
  const prefix = `${root}/.viper/releases/`;
  return Boolean(releasePath?.startsWith(prefix) && /^ui-\d+\/server\.js$/.test(releasePath.slice(prefix.length)));
}

/** Match a port listener directly, or via the known immediate parent of a Unix Next.js worker. */
export function verifiedListener(root, app, pid, line, { platform, execPath, readParent, readCommand }) {
  const unix = platform === "darwin" || platform === "linux";
  if (appMatches(root, app, line)) return { command: line };
  if (unix && app === "core" && matchesUnixCore(root, line, execPath)) return { command: line };
  if (unix && app === "ui" && matchesUnixUiLauncher(root, line, execPath)) return { command: line };
  if (!unix || app !== "ui" || !/^next-server(?: \(v[\w.+-]+\))?$/.test(line)) return null;

  const parent = readParent(pid);
  if (!Number.isSafeInteger(parent) || parent <= 1 || parent === pid) return null;
  const command = readCommand(parent);
  if (!matchesUnixUiLauncher(root, command, execPath)) return null;
  return readParent(pid) === parent && readCommand(pid) === line ? { command, parent } : null;
}

/**
 * Does this command line belong to `app` of the installation rooted at `root`?
 * Windows paths are case-insensitive, so the comparison folds case there.
 */
export function appMatches(root, app, commandLine, { caseInsensitive = process.platform === "win32" } = {}) {
  const entries = ENTRIES[app];
  if (!entries || !commandLine) return false;
  const fold = (value) => (caseInsensitive ? value.toLowerCase() : value);
  const parts = tokens(commandLine).map((token) => fold(normalize(token)));
  // Started by node itself (directly, or through scripts/lib/hidden-console.mjs): notepad.exe given our main.js is not ours.
  if (!parts.some((part) => /(^|\/)(node|node\.exe)$/.test(part))) return false;
  // Not path.resolve(): it would turn another platform's absolute path (a test's "/opt/viper-pro") into a local one.
  const base = `${fold(normalize(root)).replace(/\/+$/, "")}/`;
  return parts.some((part) => part.startsWith(base) && entries.some((entry) => entry.test(part.slice(base.length))));
}
