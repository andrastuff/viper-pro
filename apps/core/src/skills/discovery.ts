import fs from "node:fs/promises";
import path from "node:path";
import { buildDocs, rankIndexed, type MemoryCandidate } from "../memory/search.js";
import { parseSkillMarkdown } from "./frontmatter.js";
import { searchAliases } from "./search-aliases.js";
import type { SkillMetadata } from "./types.js";

const REFRESH_MS = 2_000;
const MAX_SKILLS = 100;
const MAX_MARKDOWN_BYTES = 65_536;
type Entry = { readonly directory: string; readonly metadata: SkillMetadata };

async function readEntry(root: string, name: string): Promise<Entry> {
  const directory = path.join(root, name);
  const file = path.join(directory, "SKILL.md");
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size > MAX_MARKDOWN_BYTES) throw new Error("Invalid SKILL.md");
  const handle = await fs.open(file, "r");
  try {
    const bytes = Buffer.alloc(MAX_MARKDOWN_BYTES + 1);
    let total = 0;
    while (total < bytes.length) {
      const { bytesRead } = await handle.read(bytes, total, bytes.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    const { metadata } = parseSkillMarkdown(bytes.subarray(0, total).toString("utf8"), name);
    return { directory, metadata };
  } finally { await handle.close(); }
}

async function scan(root: string) {
  const dirs = await fs.readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const candidates = dirs.filter(dir => dir.isDirectory() && !dir.name.startsWith(".") && dir.name !== "node_modules")
    .map(dir => dir.name).sort((a, b) => a.localeCompare(b));
  const entries = new Map<string, Entry>();
  const issues: string[] = [];
  for (let start = 0; start < candidates.length; start += 16) {
    const batch = candidates.slice(start, start + 16);
    const results = await Promise.allSettled(batch.map(name => readEntry(root, name)));
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled" && !entries.has(result.value.metadata.name)) {
        if (entries.size >= MAX_SKILLS) throw new Error("Skill catalog exceeds 100 entries");
        entries.set(result.value.metadata.name, result.value);
      } else issues.push(`Skill ${batch[index]?.slice(0, 64)} was not indexed: missing or invalid metadata, or duplicate name`);
    }
  }
  return new SkillCatalog(entries, issues);
}

function candidate({ metadata }: Entry): MemoryCandidate {
  return { id: metadata.name, project: "skills", kind: "skill", title: metadata.name.replace(/[-_]+/g, " "),
    body: metadata.description, tags: [...(metadata.tags ?? []), ...searchAliases(metadata.name)], updatedAt: "" };
}

/** Searchable metadata only. Package validation and revision checks are done when opening a skill. */
export class SkillCatalog {
  private readonly index;
  constructor(private readonly entries: ReadonlyMap<string, Entry>, readonly diagnostics: readonly string[]) {
    this.index = buildDocs([...entries.values()].map(candidate));
  }
  get size() { return this.entries.size; }
  get(name: string) { return this.entries.get(name); }
  list() { return [...this.entries.values()].map(entry => entry.metadata); }
  rank(query: string, limit: number) { return rankIndexed(this.index, query, limit); }
}

/** Share an in-flight scan and expire it so direct filesystem edits show up without a restart. */
export class SkillDiscovery {
  private current: { readonly until: number; readonly result: Promise<SkillCatalog> } | undefined;
  constructor(private readonly directory: string, private readonly now = Date.now) {}
  invalidate() { this.current = undefined; }
  get() {
    if (this.current && this.current.until > this.now()) return this.current.result;
    const result = scan(this.directory);
    const current = { until: Infinity, result };
    this.current = current;
    void result.then(() => {
      if (this.current === current) this.current = { until: this.now() + REFRESH_MS, result };
    }, () => { if (this.current === current) this.invalidate(); });
    return result;
  }
}
