import assert from "node:assert/strict";
import path from "node:path";
import { parseSkillMarkdown, sanitizeSkillName } from "../dist/skills/frontmatter.js";
import { SkillLoader } from "../dist/skills/loader.js";
import { SkillRunner } from "../dist/skills/runner.js";
import { SkillEngine } from "../dist/skills/index.js";

async function runTests() {
  console.log("=== Testing Phase 3: Universal Skill Engine ===");

  // 1. Frontmatter parsing tests
  console.log("[1/4] Testing Frontmatter Parser...");
  const rawMarkdown = `---
name: test-skill
description: A test skill for verification.
version: 2.1.0
tags:
  - test
  - dev
parameters:
  type: object
  properties:
    sampleParam:
      type: string
---
# Test Skill SOP
Follow these steps to execute.`;

  const parsed = parseSkillMarkdown(rawMarkdown, "fallback-name");
  assert.equal(parsed.metadata.name, "test-skill");
  assert.equal(parsed.metadata.description, "A test skill for verification.");
  assert.equal(parsed.metadata.version, "2.1.0");
  assert.deepEqual(parsed.metadata.tags, ["test", "dev"]);
  assert.equal(parsed.body, "# Test Skill SOP\nFollow these steps to execute.");

  // Test sanitize name
  assert.equal(sanitizeSkillName("My Cool Skill 2026!"), "my-cool-skill-2026");

  // 2. Loader tests
  console.log("[2/4] Testing SkillLoader on disk...");
  const skillsDir = path.resolve("skills");
  const loader = new SkillLoader(skillsDir);
  const allSkills = await loader.loadAll();

  assert(allSkills.length >= 2, "Expected at least 2 skills loaded from disk");
  const pgDoctor = await loader.get("postgres-doctor");
  assert(pgDoctor !== undefined, "Expected 'postgres-doctor' skill to be found");
  assert.equal(pgDoctor.metadata.name, "postgres-doctor");
  assert(pgDoctor.scripts.length >= 1, "Expected postgres-doctor to have at least 1 script");
  assert.equal(pgDoctor.scripts[0].runtime, "node");

  const plotter = await loader.get("python-data-plotter");
  assert(plotter !== undefined, "Expected 'python-data-plotter' skill to be found");
  assert.equal(plotter.metadata.name, "python-data-plotter");
  assert(plotter.scripts.length >= 1, "Expected python-data-plotter to have at least 1 script");
  assert.equal(plotter.scripts[0].runtime, "python");

  const list = loader.list();
  const summary = list.find(s => s.name === "postgres-doctor");
  assert(summary !== undefined, "Expected postgres-doctor in list summary");
  assert.equal(summary.scriptCount, 1);

  // 3. Runner execution tests
  console.log("[3/4] Testing SkillRunner executing postgres-doctor & python-data-plotter...");
  const runner = new SkillRunner();
  const execResult = await runner.execute(pgDoctor, {
    skill: "postgres-doctor",
    params: { database: "viper_pro", limit: 5 },
    timeoutMs: 30000,
  });

  assert.equal(execResult.exitCode, 0, `Script failed with code ${execResult.exitCode}: ${execResult.stderr}`);
  assert.equal(execResult.timedOut, false);
  assert(execResult.stdout.length > 0, "Expected non-empty stdout");

  const report = JSON.parse(execResult.stdout);
  assert.equal(report.targetDatabase, "viper_pro");
  console.log(`   -> [postgres-doctor] Target DB: ${report.targetDatabase}, Cache Hit: ${report.cacheHitRatio}%`);

  // Test Python Runner
  const pythonExecResult = await runner.execute(plotter, {
    skill: "python-data-plotter",
    params: {
      data: [
        { language: "TypeScript", users: 120 },
        { language: "Python", users: 150 },
        { language: "Rust", users: 45 },
        { language: "Go", users: 80 }
      ],
      chartType: "bar",
      title: "Programming Language Popularity Test",
      x: "language",
      y: "users",
    },
    timeoutMs: 30000,
  });

  assert.equal(pythonExecResult.exitCode, 0, `Python script failed: ${pythonExecResult.stderr}`);
  const plotOutput = JSON.parse(pythonExecResult.stdout);
  assert.equal(plotOutput.status, "success");
  assert((plotOutput.artifact?.bytes ?? plotOutput.fileSizeKb ?? 0) > 0);
  console.log(`   -> [python-data-plotter] Chart created: ${plotOutput.artifact?.path || plotOutput.outputPath}`);

  // 4. High-level SkillEngine tests
  console.log("[4/4] Testing unified SkillEngine singleton...");
  const engine = new SkillEngine(skillsDir);
  const engineList = await engine.listSkills();
  assert(engineList.some(s => s.name === "postgres-doctor"));
  assert(engineList.some(s => s.name === "narrated-slideshow" || s.name === "video-maker"), "Expected video/slideshow skill to be discovered");

  const engineExec = await engine.execute({
    skill: "postgres-doctor",
    params: { database: "viper_pro", limit: 3 },
  });
  assert.equal(engineExec.exitCode, 0);

  // Test error on missing skill
  await assert.rejects(
    async () => engine.execute({ skill: "non-existent-skill" }),
    /Skill 'non-existent-skill' not found/,
  );

  console.log("\n>>> ALL PHASE 3 TESTS PASSED SUCCESSFULLY! <<<\n");
}

runTests().catch((err) => {
  console.error("Test failure:", err);
  process.exit(1);
});
