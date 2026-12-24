export interface SearchMatch {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

const ROW = /^(\d+):([\s\S]*)$/;

/**
 * Matches of an os_grep result. New results carry text grouped by file (a file name, its `line:text` rows, a blank line;
 * a one-file search names the file in `file`); results stored before that carry an array of objects.
 */
export function parseSearchMatches(data: Readonly<Record<string, unknown>>): SearchMatch[] {
  const { matches } = data;
  if (Array.isArray(matches)) {
    return matches.filter((m): m is SearchMatch => typeof m?.file === "string" && typeof m?.line === "number" && typeof m?.text === "string");
  }
  if (typeof matches !== "string") return [];
  const single = typeof data.file === "string" ? data.file : undefined;
  let file = single;
  const found: SearchMatch[] = [];
  for (const line of matches.split("\n")) {
    if (line === "") { file = single; continue; }
    if (file === undefined) { file = line; continue; }
    const row = ROW.exec(line);
    if (row) found.push({ file, line: Number(row[1]), text: row[2] ?? "" });
  }
  return found;
}
