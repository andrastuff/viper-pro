import fs from "node:fs/promises";
import path from "node:path";
import type { SkillDefinition, SkillSummary } from "./types.js";
import { sanitizeSkillName } from "./frontmatter.js";
import { loadSkill } from "./catalog.js";
export class SkillLoader {
  private cache = new Map<string, SkillDefinition>();
  private currentDir: string;
  private issues: string[] = [];
  constructor(directory = path.resolve("skills")) { this.currentDir = path.resolve(directory); }
  get skillsDir() { return this.currentDir; }
  get diagnostics() { return [...this.issues]; }
  setSkillsDir(directory: string) { this.currentDir = path.resolve(directory); this.cache.clear(); }
  async loadAll(directory?: string) {
    if (directory) this.currentDir = path.resolve(directory);
    const found = new Map<string, SkillDefinition>(); this.issues = [];
    const entries = await fs.readdir(this.currentDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
      if (found.size >= 100) throw new Error("Skill catalog exceeds 100 entries");
      try {
        const skill = await loadSkill(path.join(this.currentDir, entry.name), entry.name);
        if (found.has(skill.metadata.name)) throw new Error("Duplicate skill name");
        found.set(skill.metadata.name, skill);
      } catch { this.issues.push(`Skill ${entry.name.slice(0, 64)} was not loaded: invalid metadata, scripts or schema`); }
    }
    this.cache = found; return [...found.values()];
  }
  async get(name: string) { return this.cache.get(sanitizeSkillName(name)); }
  list(): readonly SkillSummary[] {
    return [...this.cache.values()].map(skill => ({
      name: skill.metadata.name,
      description: skill.metadata.description,
      parameters: skill.metadata.parameters ?? { type: "object" },
      revision: skill.revision,
      scriptCount: skill.scripts.length,
      runtimes: [...new Set(skill.scripts.map(script => script.runtime))],
      ...(skill.metadata.version ? { version: skill.metadata.version } : {}),
      ...(skill.metadata.tags ? { tags: skill.metadata.tags } : {}),
    }));
  }
  refresh() { return this.loadAll(); }
}
