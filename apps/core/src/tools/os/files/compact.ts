import path from "node:path";
import { normalizeOsPath } from "../paths.js";
import type { DirectoryListOptions, GrepOptions } from "../types.js";
import { listDirectory } from "./list.js";
import { grepFiles } from "./grep.js";

/**
 * Model-facing shape of os_directory_list / os_grep. Every tool result is re-read by the model on all later calls of the run,
 * so repeated prefixes, keys and flags cost tokens again and again (2026-12-22 bench: these two tools were ~85% of all
 * tool-result text). The information is kept, as text grouped by path: a folder or file is named once, above its rows.
 * The web UI parses `matches` (ui/src/lib/chat/search-matches.ts), so change both together.
 */
const posix = (value: string) => value.split(path.sep).join("/");
/** One row is one line: a line break inside a file name would otherwise look like another entry. */
const oneLine = (value: string) => value.replace(/\r/g, "\\r").replace(/\n/g, "\\n");

/** Rows under a heading that is written once; groups and rows keep the order in which they were found. */
function grouped(rows: readonly { readonly heading: string; readonly row: string }[]): string {
  const groups = new Map<string, string[]>();
  for (const { heading, row } of rows) {
    const group = groups.get(heading);
    if (group) group.push(row); else groups.set(heading, [row]);
  }
  return [...groups].map(([heading, list]) => [...(heading ? [heading] : []), ...list].join("\n")).join("\n\n");
}

export async function listDirectoryCompact(requested: DirectoryListOptions) {
  // maxDepth above 1 only means something for a recursive listing; without recursive it was silently a flat listing and
  // the agent kept listing deeper folders one by one (2026-12-22 bench). An explicit recursive: false is respected.
  const options = requested.recursive === undefined && (requested.maxDepth ?? 1) > 1 ? { ...requested, recursive: true } : requested;
  const full = await listDirectory(options);
  // A directory that has a listed descendant is implied by that descendant's path ("a/b.ts" names "a/"), so its own
  // entry is dropped. Directories with nothing listed below them (empty, or at the depth limit) stay.
  const implied = new Set<string>();
  for (const item of full.items) {
    let dir = path.dirname(item.path);
    while (dir.length > full.path.length && !implied.has(dir)) { implied.add(dir); dir = path.dirname(dir); }
  }
  const rows = full.items.filter(item => !(item.isDirectory && implied.has(item.path))).map(item => {
    const relative = oneLine(posix(path.relative(full.path, item.path)));
    const cut = relative.lastIndexOf("/") + 1;
    // Recursive listings are long and re-read on every later call: dates are kept only for flat listings.
    const facts = [...(item.isDirectory ? [] : [item.sizeBytes]), ...(options.recursive ? [] : [item.modifiedAt.slice(0, 10)])];
    return { heading: cut ? `${relative.slice(0, cut)}:` : "", row: [relative.slice(cut) + (item.isDirectory ? "/" : ""), ...facts].join(" ") };
  });
  // Entries directly in the listed folder have no heading, so they must come before the first one.
  rows.sort((a, b) => Number(a.heading !== "") - Number(b.heading !== ""));
  const note = options.recursive ? "grouped by folder (relative to path); rows: name bytes; trailing / = directory"
    : "rows: name bytes modified; trailing / = directory";
  return { path: full.path, note, items: grouped(rows), totalCount: full.totalCount, truncated: full.truncated };
}

export async function grepFilesCompact(options: GrepOptions, signal?: AbortSignal) {
  const full = await grepFiles(options, signal);
  const root = normalizeOsPath(options.path);
  const files = new Set(full.matches.map(match => match.file));
  // A search of one file: the file is named once instead of in every match.
  if (files.size === 1 && files.has(root)) {
    return { ...full, file: root, matches: full.matches.map(({ line, text }) => `${line}:${text}`).join("\n") };
  }
  const { matches, ...rest } = full;
  // Same layout as `rg --heading -n`: the file, then its `line:text` rows, a blank line between files.
  return { ...rest, root, matches: grouped(matches.map(({ file, line, text }) => ({ heading: oneLine(posix(path.relative(root, file))), row: `${line}:${text}` }))) };
}
