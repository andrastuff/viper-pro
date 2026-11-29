import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const scripts = path.resolve("skills/video-producer/scripts");
const venv = path.resolve("../../.venv/bin/python");
const python = fs.existsSync(venv) ? venv : "python3";
const py = code => spawnSync(python, ["-I", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(scripts)})\n${code}`], { encoding: "utf8" });
const hasPillow = py("import PIL").status === 0;
const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

test("the narrator direction is sent as director's notes, never as a prefix that gets read aloud", () => {
  const r = py(`from tts import prompt_for, cache_name
p = prompt_for("Pendapatan naik.", "hangat, tempo sedang")
assert p.startswith("### DIRECTOR'S NOTES") and p.rstrip().endswith("Pendapatan naik."), p
assert "TRANSCRIPT" in p
assert prompt_for("Halo.", "") == "Halo."
assert cache_name("a", "Kore", "s", "m") != cache_name("a", "Puck", "s", "m")
print("ok")`);
  assert.equal(r.stdout.trim(), "ok", r.stderr);
});

test("subtitle cues follow sentences, fit the line budget and cover the narration exactly", () => {
  const r = py(`from subtitles import chunks, timed_cues, to_srt
text = "Pendapatan tumbuh dua puluh tiga persen secara tahunan. Tiga pendorong utama: ekspansi armada di Jawa Timur, kontrak korporasi baru, dan efisiensi bahan bakar yang signifikan."
parts = chunks(text, 56)
assert all(len(p) <= 56 * 1.3 for p in parts), parts  # orphan words may be folded into the previous cue
assert parts[0] == "Pendapatan tumbuh dua puluh tiga persen secara tahunan.", parts
cues = timed_cues(text, 0.45, 10.0, 56)
assert abs(cues[0][0] - 0.45) < 1e-6 and abs(cues[-1][1] - 10.45) < 0.01
assert all(a < b for a, b, _ in cues)
srt = to_srt([(0, 1.5, "Halo"), (61.25, 3725.5, "Akhir")])
assert "00:00:01,500" in srt and "00:01:01,250 --> 01:02:05,500" in srt, srt
print("ok")`);
  assert.equal(r.stdout.trim(), "ok", r.stderr);
});

test("scene start times account for transition overlap", () => {
  const r = py(`from render import offsets
assert offsets([5.0, 4.0, 6.0], 0.6) == [0.0, 4.4, 7.8], offsets([5.0, 4.0, 6.0], 0.6)
print("ok")`);
  assert.equal(r.stdout.trim(), "ok", r.stderr);
});

test("storyboard paths stay inside the workspace and bad storyboards fail with a JSON error", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-vp-"));
  try {
    const run = params => spawnSync(python, ["-I", path.join(scripts, "produce.py")], { encoding: "utf8",
      env: { PATH: process.env.PATH, VIPER_PRO_WORKSPACE_ROOT: root, VIPER_SKILL_PARAMS: JSON.stringify(params) } });
    for (const [params, message] of [
      [{ storyboard: "../outside.json" }, /inside the workspace/],
      [{ storyboard: "nope.json" }, /not found/],
      [{ scenes: [] }, /1-40 scenes/],
      [{ scenes: [{ narration: "x" }], format: "8k" }, /Unknown format/],
      [{ scenes: [{ narration: "x".repeat(1600) }] }, /over 1500/],
    ]) {
      const r = run(params);
      assert.notEqual(r.status, 0);
      assert.match(JSON.parse(r.stdout).error, message);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("renders a silent two-scene square video end to end", { skip: !(hasPillow && hasFfmpeg) && "needs Pillow and ffmpeg" }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-vp-"));
  try {
    const params = { title: "Uji", format: "square-1080p", fps: 24, scenes: [
      { duration: 1.2, visual: { type: "title", heading: "Judul", subheading: "Sub" } },
      { duration: 1.2, visual: { type: "stat", value: "+23%", label: "Pendapatan" } }] };
    const r = spawnSync(python, ["-I", path.join(scripts, "produce.py")], { encoding: "utf8", timeout: 120000,
      env: { PATH: process.env.PATH, VIPER_PRO_WORKSPACE_ROOT: root, VIPER_SKILL_PARAMS: JSON.stringify(params) } });
    const out = JSON.parse(r.stdout);
    assert.equal(out.status, "success", r.stdout);
    assert.equal(out.resolution, "1080x1080");
    assert.ok(fs.statSync(path.join(root, out.video)).size > 10_000);
    assert.ok(fs.existsSync(path.join(root, out.thumbnail)));
    // each scene also carries the 0.6 s transition into the next: (1.2 + 0.6) * 2 - 0.6
    assert.ok(Math.abs(out.durationSeconds - 3.0) < 0.2, String(out.durationSeconds));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("render plans and GitHub render settings refuse unsafe input", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-vp-"));
  try {
    fs.writeFileSync(path.join(root, "plan.json"), JSON.stringify({ lead: 0, xfade: 0, output: "video.mp4", thumbAt: 0, transitions: ["fade"],
      opts: { fps: 24, size: [64, 64] }, scenes: [{ frame: "../../etc/passwd", motion: "none", audio: null, cues: [], duration: 1, clip: "c.mkv" }] }));
    const r = py(`from plan import execute
try:
    execute(${JSON.stringify(root)})
except ValueError as e:
    print("refused", e)`);
    assert.match(r.stdout, /refused Plan path escapes/, r.stderr);
    const repo = py(`import os
os.environ.pop("VIPER_VIDEO_RENDER_REPO", None)  # the suite may load .env; only the parameter is under test
from remote import render_repo
for value in ["", "not a repo", "a/b; rm -rf /"]:
    try:
        render_repo({"githubRepo": value}); print("accepted", value)
    except ValueError:
        pass
print("ok")`);
    assert.equal(repo.stdout.trim(), "ok", repo.stdout + repo.stderr);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("a video needs an explicit ratio: aspect words map to formats and a missing ratio asks the user", () => {
  const r = py(`from common import resolve_format
assert resolve_format("9:16") == "vertical-1080p"
assert resolve_format("Reels") == "vertical-1080p"
assert resolve_format("4:5") == "portrait-1080p"
assert resolve_format("16:9") == "landscape-1080p"
assert resolve_format("landscape-4k") == "landscape-4k"
for bad in ["", None]:
    try:
        resolve_format(bad); print("accepted")
    except ValueError as e:
        assert "tanyakan" in str(e)
print("ok")`);
  assert.equal(r.stdout.trim(), "ok", r.stdout + r.stderr);
});
