import { parseDocument } from "yaml";
import type { SkillMetadata } from "./types.js";
export interface ParsedFrontmatter { readonly metadata: SkillMetadata; readonly body: string }
export function sanitizeSkillName(raw: string) {
  const name = raw.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) throw new Error("Invalid skill name");
  return name;
}
export function parseSkillMarkdown(content: string, fallbackName: string): ParsedFrontmatter {
  if (Buffer.byteLength(content) > 65536) throw new Error("Skill instructions exceed size limit");
  const normalized = content.replace(/^\ufeff/, "").replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(normalized);
  const header = match ? metadata(match[1] ?? "") : {};
  const body = match ? match[2] ?? "" : normalized;
  const slug = string(header.name, fallbackName);
  return { metadata: { name: sanitizeSkillName(slug),
    description: string(header.description, body.split("\n").find(line => line.startsWith("# "))?.slice(2) ?? fallbackName).slice(0, 2048),
    parameters: record(header.parameters), ...(typeof header.version === "string" ? { version: header.version } : {}),
    ...(Array.isArray(header.tags) ? { tags: header.tags.filter((tag): tag is string => typeof tag === "string").slice(0, 16) } : {}) }, body: body.trim() };
}
function metadata(source: string): Record<string, unknown> {
  const parsed = parseDocument(source, { uniqueKeys: true, schema: "core" });
  if (parsed.errors.length) throw new Error("Invalid skill YAML frontmatter");
  const value: unknown = parsed.toJS({ maxAliasCount: 0 });
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Skill metadata must be an object");
  return value as Record<string, unknown>;
}
function string(value: unknown, fallback: string) { return typeof value === "string" && value.trim() ? value.trim() : fallback; }
function record(value: unknown): Record<string, unknown> {
  if (value === undefined) return { type: "object", properties: {} };
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Skill parameters must be a JSON Schema object");
  return value as Record<string, unknown>;
}
