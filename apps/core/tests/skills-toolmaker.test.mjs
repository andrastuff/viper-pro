import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { SkillLoader } from "../src/skills/loader.js";
import {
  validateSkillProposal,
  buildSkillMarkdownContent,
  dryRunSkillScript,
  commitSkillProposal,
} from "../src/skills/toolmaker.js";

async function createTempSkillsDir() {
  const tmp = path.join(os.tmpdir(), "viper-toolmaker-test-" + randomUUID());
  await fs.mkdir(tmp, { recursive: true });
  return tmp;
}

test("autonomous toolmaker: validation, dry-run, and proposal commit", async (t) => {
  const dir = await createTempSkillsDir();
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });

  const loader = new SkillLoader(dir);
  await loader.loadAll();

  await t.test("rejects invalid skill names and traversal paths", () => {
    assert.throws(() => {
      validateSkillProposal({
        name: "postgres-doctor",
        description: "Attempt overwrite builtin",
        instructions: "Do some queries",
      });
    }, /Cannot overwrite built-in skill/);

    assert.throws(() => {
      validateSkillProposal({
        name: "my-skill",
        description: "Valid desc",
        instructions: "Valid instructions",
        scripts: { "../../etc/passwd": "bad" },
      });
    }, /Invalid script path/);

    assert.throws(() => {
      validateSkillProposal({
        name: "my-skill",
        description: "Valid desc",
        instructions: "Valid instructions",
        scripts: { "..\\..\\evil.js": "bad" },
      });
    }, /Invalid script path/);

    assert.throws(() => {
      validateSkillProposal({
        name: "my-skill",
        description: "Valid desc",
        instructions: "Valid instructions",
        scripts: { "C:\\Windows\\System32\\calc.py": "bad" },
      });
    }, /Invalid script path/);

    assert.throws(() => {
      validateSkillProposal({
        name: "my-skill",
        description: "Valid desc",
        instructions: "Valid instructions",
        scripts: { "scripts/script.badext": "content" },
      });
    }, /Unsupported script extension/);
  });

  await t.test("builds valid markdown frontmatter", () => {
    const md = buildSkillMarkdownContent({
      name: "nginx-log-parser",
      description: "Fast parser for nginx access logs",
      instructions: "1. Read access.log\n2. Count status codes",
      tags: ["nginx", "logs"],
    });
    assert.match(md, /name: nginx-log-parser/);
    assert.match(md, /tags: \["nginx", "logs"\]/);
    assert.match(md, /# nginx-log-parser SOP/);
  });

  await t.test("executes dry-run test in ephemeral sandbox", async () => {
    const nodeScript = `
      const input = process.env.VIPER_TEST_INPUT || "test";
      console.log("PARSED: " + input.toUpperCase());
    `;
    const res = await dryRunSkillScript({
      runtime: "node",
      scriptContent: nodeScript,
      testInput: "nginx-status-200",
    });
    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.match(res.stdout, /PARSED: NGINX-STATUS-200/);
  });

  await t.test("commits skill proposal and refreshes catalog", async () => {
    const result = await commitSkillProposal(
      dir,
      {
        name: "nginx-log-parser",
        description: "Autonomous toolmaker generated nginx log parser",
        instructions: "Langkah 1: Baca log.\nLangkah 2: Hitung rasio error.",
        tags: ["nginx", "analytics"],
        scripts: {
          "scripts/parser.js": `console.log(JSON.stringify({ ok: true, count: 42 }));`,
        },
        explanation: "Dibuat otomatis untuk mempercepat analisis log Nginx.",
      },
      loader
    );

    assert.equal(result.ok, true);
    assert.equal(result.installed, true);
    assert.equal(result.name, "nginx-log-parser");
    assert.equal(result.scriptCount, 1);

    // Verify it is now discoverable in the loader
    const loaded = await loader.get("nginx-log-parser");
    assert.ok(loaded);
    assert.equal(loaded.metadata.name, "nginx-log-parser");
    assert.equal(loaded.scripts.length, 1);
    assert.equal(loaded.scripts[0].relativePath, "scripts/parser.js");
  });

  await t.test("sanitizes host environment in dry-run to prevent credential leakage", async () => {
    process.env.TEST_HOST_SECRET = "SUPER_SECRET_TOKEN_DO_NOT_LEAK";
    const leakCheckScript = `
      console.log("SECRET:" + (process.env.TEST_HOST_SECRET || "NOT_LEAKED"));
    `;
    const res = await dryRunSkillScript({
      runtime: "node",
      scriptContent: leakCheckScript,
    });
    delete process.env.TEST_HOST_SECRET;
    assert.equal(res.ok, true);
    assert.match(res.stdout, /SECRET:NOT_LEAKED/);
    assert.doesNotMatch(res.stdout, /SUPER_SECRET_TOKEN_DO_NOT_LEAK/);
  });

  await t.test("atomically replaces skill directory on update without orphaned scripts", async () => {
    // Update nginx-log-parser with a new script v2, removing parser.js
    const updatedResult = await commitSkillProposal(
      dir,
      {
        name: "nginx-log-parser",
        description: "Updated parser v2",
        instructions: "Updated instructions v2",
        scripts: {
          "scripts/v2_analyzer.js": "console.log('v2');",
        },
      },
      loader
    );

    assert.equal(updatedResult.ok, true);
    assert.equal(updatedResult.scriptCount, 1);
    assert.deepEqual(updatedResult.scripts, ["scripts/v2_analyzer.js"]);

    // Verify parser.js was atomically cleaned up and only v2 exists
    const loaded = await loader.get("nginx-log-parser");
    assert.ok(loaded);
    assert.equal(loaded.scripts.length, 1);
    assert.equal(loaded.scripts[0].relativePath, "scripts/v2_analyzer.js");
  });
});
