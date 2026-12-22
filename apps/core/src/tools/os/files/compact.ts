import path from "node:path";
import { normalizeOsPath } from "../paths.js";
import type { DirectoryListOptions, GrepOptions } from "../types.js";
import { listDirectory } from "./list.js";
import { grepFiles } from "./grep.js";

/**
 * Model-facing shape of os_directory_list / os_grep. Every tool result is re-read by the model on all later calls of the run,
 * so repeated absolute prefixes and redundant flags cost tokens again and again (2026-12-22 bench: these two tools were ~85%
 * of all tool-result text). The information is kept: paths become relative to the listed/searched root (given once),
 * directories end with "/", and the modification time keeps its date.
 */
const posix = (value: string) => value.split(path.sep).join("/");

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
  const items = full.items.filter(item => !(item.isDirectory && implied.has(item.path))).map(item => {
    const name = posix(path.relative(full.path, item.path)) + (item.isDirectory ? "/" : "");
    // Recursive listings are long and re-read on every later call: dates are kept only for flat listings.
    const modified = options.recursive ? {} : { modified: item.modifiedAt.slice(0, 10) };
    return item.isDirectory ? { name, ...modified } : { name, sizeBytes: item.sizeBytes, ...modified };
  });
  const note = "name is relative to path; a trailing / marks a directory; a directory with listed contents is not listed itself"
    + (options.recursive ? "; recursive listings omit modified dates (list the folder non-recursively for them)" : "");
  return { path: full.path, note, items, totalCount: full.totalCount, truncated: full.truncated };
}

export async function grepFilesCompact(options: GrepOptions, signal?: AbortSignal) {
  const full = await grepFiles(options, signal);
  const root = normalizeOsPath(options.path);
  const files = new Set(full.matches.map(match => match.file));
  // A search of one file: the file is named once instead of in every match.
  if (files.size === 1 && files.has(root)) {
    return { ...full, file: root, matches: full.matches.map(({ line, text }) => ({ line, text })) };
  }
  const { matches, ...rest } = full;
  return { ...rest, root, matches: matches.map(match => ({ ...match, file: posix(path.relative(root, match.file)) })) };
}
