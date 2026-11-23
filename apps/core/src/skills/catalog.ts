import path from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parseSkillMarkdown } from "./frontmatter.js";
import type { SkillDefinition, SkillRuntime, SkillScript } from "./types.js";
import { packageFiles, packageRevision, type PackageFile } from "./package-files.js";
const RUNTIMES: Record<string, SkillRuntime> = { '.py': 'python', '.js': 'node', '.mjs': 'node', '.cjs': 'node', '.ts': 'node', '.ps1': 'powershell', '.sh': 'bash', '.bash': 'bash', '.sql': 'sql' };
function readText(files: readonly PackageFile[], name: string) {
  const file = files.find(item => item.relative === name);
  if (!file) return undefined;
  if (file.bytes.length > 65536) throw new Error("Skill metadata exceeds size limit");
  return file.bytes.toString("utf8");
}
export async function loadSkill(dir: string, folder: string): Promise<SkillDefinition> {
  const files = await packageFiles(dir); const content = readText(files, "SKILL.md");
  if (content === undefined) throw new Error("Missing SKILL.md");
  const parsed = parseSkillMarkdown(content, folder);
  const { parameters, requestedEntry } = manifest(files, parsed.metadata.parameters);
  new Ajv2020({ strict: false, allErrors: false, validateFormats: false }).compile(parameters ?? { type: "object" });
  if (Buffer.byteLength(JSON.stringify(parameters)) > 16384) throw new Error("Skill schema exceeds budget");
  const scripts = discover(files); const revision = packageRevision(files);
  const entry = entryScript(scripts, requestedEntry);
  return { metadata: { ...parsed.metadata, parameters }, skillDir: dir, instructions: parsed.body, scripts, entryScript: entry, revision };
}
function manifest(files: readonly PackageFile[], fallback: Record<string, unknown> | undefined) {
  const json = readText(files, "tool.json"); if (json === undefined) return { parameters: fallback, requestedEntry: undefined };
  const tool = JSON.parse(json) as Record<string, unknown>;
  return { parameters: (tool.inputSchema ?? tool.parameters ?? tool) as Record<string, unknown>,
    requestedEntry: typeof tool.entry === "string" ? tool.entry : undefined };
}
function entryScript(scripts: readonly SkillScript[], requested?: string) {
  if (requested) { const found = scripts.find(script => script.relativePath === requested); if (!found) throw new Error("Skill entry is unavailable"); return found; }
  return scripts.find(script => /^(run|main|index)\./.test(script.name)) ?? (scripts.length === 1 ? scripts[0] : undefined);
}
function discover(files: readonly PackageFile[]) {
  const scripts: SkillScript[] = [];
  for (const file of files) {
    const runtime = RUNTIMES[path.extname(file.relative)];
    if (!file.relative.startsWith("scripts/") || !runtime) continue;
    if (scripts.length >= 32) throw new Error("Too many skill scripts");
    scripts.push({ name: path.basename(file.relative), relativePath: file.relative, absolutePath: file.absolute, runtime });
  }
  return scripts;
}
