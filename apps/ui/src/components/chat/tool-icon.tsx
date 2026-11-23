import {
  Brain, Braces, Container, Cpu, FilePenLine, FileSearch, FileText, Folder, GitBranch, Globe, ListTodo, Search, Sparkles,
  SquareTerminal, Wrench, type LucideIcon,
} from "lucide-react";

/** Ordered: the first matching pattern wins (tool names are stable MCP names, e.g. os_file_read). */
const ICONS: readonly (readonly [RegExp, LucideIcon])[] = [
  [/progress|todo|plan|checklist/i, ListTodo],
  [/python|kernel|notebook/i, Braces],
  [/(shell|exec|sandbox|job_|process|command|terminal)/i, SquareTerminal],
  [/(file_(write|edit)|_edit$|_write$|patch)/i, FilePenLine],
  [/(grep|search|find|lookup)/i, Search],
  [/(file_read|_read$|read_page)/i, FileText],
  [/(directory|_list$|tree|folder)/i, Folder],
  [/git/i, GitBranch],
  [/docker|container/i, Container],
  [/(system|os_info|stats|net_|service|diagnostic)/i, Cpu],
  [/(memory|recall|procedure)/i, Brain],
  [/skill/i, Sparkles],
  [/(http|web|url|fetch|browse)/i, Globe],
  [/(inspect|check|review)/i, FileSearch],
];

export function toolIcon(name: string): LucideIcon {
  const value = name.toLowerCase();
  return ICONS.find(([pattern]) => pattern.test(value))?.[1] ?? Wrench;
}
