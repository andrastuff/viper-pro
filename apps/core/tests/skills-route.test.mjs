import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { SkillLoader } from "../src/skills/loader.js";
import { registerSkillsRoutes, BUILTIN_SKILLS } from "../src/skills/route.js";

async function createTempSkillsDir() {
  const tmp = path.join(os.tmpdir(), "viper-skills-test-" + randomUUID());
  await fs.mkdir(path.join(tmp, "postgres-doctor"), { recursive: true });
  await fs.writeFile(
    path.join(tmp, "postgres-doctor", "SKILL.md"),
    `---\nname: postgres-doctor\ndescription: Test PG doctor\nparameters:\n  type: object\n---\n# SOP\nHealth check SOP`,
    "utf8"
  );
  return tmp;
}

test("skills routes: list, detail, upload, and delete lifecycle", async (t) => {
  const dir = await createTempSkillsDir();
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });

  const loader = new SkillLoader(dir);
  const app = Fastify();
  registerSkillsRoutes(app, loader);
  await app.ready();

  await t.test("GET /api/v1/skills lists installed skills", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/skills" });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.skills.length, 1);
    assert.equal(body.skills[0].name, "postgres-doctor");
    assert.equal(body.skills[0].isBuiltin, true);
  });

  await t.test("GET /api/v1/skills/:name returns skill details", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/skills/postgres-doctor" });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.skill.name, "postgres-doctor");
    assert.match(body.skill.instructions, /Health check SOP/);
  });

  await t.test("POST /api/v1/skills rejects overwriting built-in skill", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/skills",
      payload: {
        content: "---\nname: postgres-doctor\ndescription: fake\n---\n# Fake",
      },
    });
    assert.equal(res.statusCode, 403);
  });

  await t.test("POST /api/v1/skills uploads new custom skill with script", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/skills",
      payload: {
        content: "---\nname: csv-cleaner\ndescription: Cleans CSV files\nversion: 1.0.0\ntags: [data, csv]\n---\n# CSV SOP\nHow to clean CSV files.",
        scripts: {
          "scripts/clean.py": "print('cleaned')",
        },
      },
    });
    assert.equal(res.statusCode, 201);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.skill.name, "csv-cleaner");

    // Verify it appears in listing
    const listRes = await app.inject({ method: "GET", url: "/api/v1/skills" });
    const listBody = listRes.json();
    const custom = listBody.skills.find((s) => s.name === "csv-cleaner");
    assert.ok(custom);
    assert.equal(custom.isBuiltin, false);
    assert.equal(custom.scriptCount, 1);
  });

  await t.test("DELETE /api/v1/skills/:name refuses deleting built-in skill", async () => {
    const res = await app.inject({ method: "DELETE", url: "/api/v1/skills/postgres-doctor" });
    assert.equal(res.statusCode, 403);
  });

  await t.test("DELETE /api/v1/skills/:name deletes custom skill", async () => {
    const res = await app.inject({ method: "DELETE", url: "/api/v1/skills/csv-cleaner" });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.deleted, "csv-cleaner");

    // Verify it is gone
    const getRes = await app.inject({ method: "GET", url: "/api/v1/skills/csv-cleaner" });
    assert.equal(getRes.statusCode, 404);
  });
});
