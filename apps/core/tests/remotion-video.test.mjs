import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { chunks, resolveFormat, sceneCues, toSrt, totalFrames, workspacePath } from "../skills/remotion-video/scripts/timeline.mjs";
import { promptFor } from "../skills/remotion-video/scripts/tts.mjs";
import { SkillLoader } from "../src/skills/loader.ts";

test("a Remotion video needs an explicit ratio; ratios and platform words map to formats", () => {
  assert.equal(resolveFormat("9:16"), "vertical-1080p");
  assert.equal(resolveFormat("TikTok"), "vertical-1080p");
  assert.equal(resolveFormat("4:5"), "portrait-1080p");
  assert.equal(resolveFormat("landscape-4k"), "landscape-4k");
  assert.throws(() => resolveFormat(""), /tanyakan ke pengguna/);
  assert.throws(() => resolveFormat("8k"), /Unknown format/);
});

test("captions never leave a one-word orphan and cover the narration frames exactly", () => {
  assert.deepEqual(chunks("Ribuan bisnis sudah bergabung, dan pertumbuhannya dua puluh tiga persen.", 34),
    ["Ribuan bisnis sudah bergabung,", "dan pertumbuhannya dua puluh tiga persen."]);
  const cues = sceneCues("Kelola semua platform bisnis Anda cukup dengan satu login. Coba gratis hari ini.", 12, 150, 34);
  assert.equal(cues[0].from, 12);
  assert.equal(cues.at(-1).to, 162);
  assert.ok(cues.every((c) => c.from < c.to));
});

test("SRT times follow scene starts after transition overlap", () => {
  const scenes = [{ durationInFrames: 90, cues: [{ from: 0, to: 30, text: "a" }] }, { durationInFrames: 90, cues: [{ from: 15, to: 45, text: "b" }] }];
  assert.equal(totalFrames(scenes, 15), 165);
  const srt = toSrt(scenes, 15, 30);
  assert.match(srt, /00:00:00,000 --> 00:00:01,000\na/);
  assert.match(srt, /00:00:03,000 --> 00:00:04,000\nb/); // scene 2 starts at frame 75; cue 15..45
});

test("narration direction is sent as director's notes, never read aloud", () => {
  const prompt = promptFor("Halo.", "energik");
  assert.ok(prompt.startsWith("### DIRECTOR'S NOTES") && prompt.endsWith("Halo."));
  assert.equal(promptFor("Halo.", ""), "Halo.");
});

test("storyboard paths stay inside the workspace and bad input fails with a JSON error", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-rm-"));
  try {
    assert.throws(() => workspacePath(root, "../x.json"), /inside the workspace/);
    const run = (params) => spawnSync(process.execPath, [path.resolve("skills/remotion-video/scripts/produce.mjs")], { encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, VIPER_PRO_WORKSPACE_ROOT: root, VIPER_SKILL_PARAMS: JSON.stringify(params) } });
    for (const [params, message] of [[{ storyboard: "../o.json" }, /inside the workspace/], [{ scenes: [] }, /1-40 scenes/],
      [{ scenes: [{ visual: { type: "hologram" } }], format: "9:16" }, /unknown visual type/], [{ scenes: [{ narration: "x" }] }, /rasio/]]) {
      const result = run(params);
      assert.notEqual(result.status, 0);
      assert.match(JSON.parse(result.stdout).error, message);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("the skill package loads (template node_modules never shipped) with its entry script", async () => {
  const loader = new SkillLoader("skills");
  await loader.loadAll();
  const skill = await loader.get("remotion-video");
  assert.ok(skill, loader.diagnostics.join("; "));
  assert.equal(skill.entryScript.relativePath, "scripts/produce.mjs");
});
