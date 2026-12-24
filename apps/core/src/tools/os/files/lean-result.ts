/**
 * Model-facing form of os_file_read / os_file_edit results. A result is sent once at full price and again with every later
 * call, so fields the model already has are left out: the path it passed itself, a size next to totalLines, flags in their
 * normal state and the same value under two names. Applied after the display limit, which still needs the full page fields.
 * startLine/endLine stay: the read-loop guard (runtime/read-loop.ts) measures overlap with them.
 */
type Fields = Record<string, unknown>;

function omit(result: Fields, names: readonly string[]): Fields {
  return Object.fromEntries(Object.entries(result).filter(([name]) => !names.includes(name)));
}

function leanRead(result: Fields): Fields {
  if (typeof result.content !== "string") return result;
  return omit(result, ["path", ...(typeof result.totalLines === "number" ? ["sizeBytes"] : []),
    ...(result.truncated === false ? ["truncated"] : []), ...(result.nextRead === undefined ? [] : ["nextStartLine"])]);
}

function leanEdit(result: Fields): Fields {
  if (!Array.isArray(result.snippets)) return result;
  // Every row carries its line number, so the excerpts need no range of their own.
  const snippets = (result.snippets as readonly { readonly text: string }[]).map(item => item.text).join("\n...\n");
  // diffSummary states the count; dirtyFilesRemaining names the files and says how many more there are.
  return { ...omit(result, ["path", "replacementsCount", "dirtyFilesCount", ...(result.unchanged === false ? ["unchanged"] : [])]), snippets };
}

export function leanFileResult(toolName: string, result: Fields): Fields {
  if (toolName === "os_file_read") return leanRead(result);
  return toolName === "os_file_edit" ? leanEdit(result) : result;
}
