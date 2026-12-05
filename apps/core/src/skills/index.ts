import { SkillLoader } from "./loader.js";
import path from "node:path";
import { SkillRunner } from "./runner.js";
import type { SkillRunnerConfig } from "./runner.js";
import { skillSnapshot } from "./snapshot.js";
import type { SkillDefinition, SkillExecutionOptions, SkillExecutionResult, SkillSummary } from "./types.js";

export * from "./types.js";
export * from "./frontmatter.js";
export * from "./loader.js";
export * from "./runner.js";
export * from "./toolmaker.js";

export class SkillEngine {
  private readonly loader: SkillLoader;
  private readonly runner: SkillRunner;
  private initialized = false;

  constructor(skillsDir?: string, runnerConfig: SkillRunnerConfig = {}) {
    this.loader = new SkillLoader(skillsDir);
    this.runner = new SkillRunner(runnerConfig);
  }

  public get loaderRef(): SkillLoader {
    return this.loader;
  }

  public get skillsDir(): string {
    return this.loader.skillsDir;
  }

  public async init(): Promise<void> {
    if (!this.initialized) {
      await this.loader.loadAll();
      this.initialized = true;
    }
  }

  public async listSkills(): Promise<readonly SkillSummary[]> {
    await this.init();
    return this.loader.list();
  }

  public async getSkill(name: string): Promise<SkillDefinition | undefined> {
    await this.init();
    return this.loader.get(name);
  }

  public async refresh(): Promise<readonly SkillDefinition[]> {
    const skills = await this.loader.refresh();
    this.initialized = true;
    return skills;
  }

  public async execute(options: SkillExecutionOptions): Promise<SkillExecutionResult> {
    const skill = await this.loader.loadSelected(options.skill);
    if (!skill) {
      const available = (await this.loader.catalog()).list().map(s => s.name).join(", ");
      throw new Error(`Skill '${options.skill}' not found. Available skills: [${available || "none"}]`);
    }

    const snapshot = await skillSnapshot(skill);
    try { return await this.runner.execute(snapshot.skill, options); } finally { await snapshot.close(); }
  }
}

// Global default instance
let defaultEngine: SkillEngine | undefined;
let defaultDirectory: string | undefined;

export function getSkillEngine(skillsDir?: string): SkillEngine {
  const directory = path.resolve(skillsDir ?? "skills");
  if (!defaultEngine || defaultDirectory !== directory) {
    defaultEngine = new SkillEngine(directory); defaultDirectory = directory;
  }
  return defaultEngine;
}
