/**
 * Classifies tool names into UI view kinds for specialized rendering (diffs, terminals,
 * checklists, rich previews) in the agentic chat experience.
 */

export type ToolKind =
  | "file-write"
  | "file-edit"
  | "shell"
  | "python"
  | "job"
  | "progress"
  | "file-read"
  | "search"
  | "system"
  | "browser-screenshot"
  | "browser-handover"
  | "other";

const PATTERNS: readonly (readonly [RegExp, ToolKind])[] = [
  [/progress/i, "progress"],
  [/python|kernel|notebook/i, "python"],
  [/job_/i, "job"],
  [/(file_edit|_edit$|patch)/i, "file-edit"],
  [/(file_write|_write$)/i, "file-write"],
  [/(file_read|_read$|read_page|web_read_doc)/i, "file-read"],
  [/(grep|search|find)/i, "search"],
  [/(shell|exec|sandbox|command|terminal)/i, "shell"],
  [/(system|os_info|stats|diagnostic|detector)/i, "system"],
  [/screenshot/i, "browser-screenshot"],
  [/handover/i, "browser-handover"],
];

function normalize(name: string): string {
  const parts = name.includes("__") ? name.split("__") : name.includes(":") ? name.split(":") : [name];
  return (parts.at(-1) ?? "").toLowerCase().trim();
}

/**
 * Maps a tool name (local or remote MCP name) to its functional UI view kind.
 */
export function toolKind(name: string): ToolKind {
  const value = normalize(name);
  if (!value) return "other";
  return PATTERNS.find(([pattern]) => pattern.test(value))?.[1] ?? "other";
}
