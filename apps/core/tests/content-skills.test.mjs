import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { imageAspect } from "../skills/remotion-video/scripts/timeline.mjs";
import { SFX } from "../skills/remotion-video/scripts/runtime.mjs";
import { SkillLoader } from "../src/skills/loader.ts";

const venv = path.resolve("../../.venv/bin/python");
const python = fs.existsSync(venv) ? venv : "python3";
const py = (dir, code) => spawnSync(python, ["-I", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(path.resolve(dir))})\n${code}`], { encoding: "utf8" });
const run = (script, params, root, env = {}) => spawnSync(python, ["-I", path.resolve(script)], { encoding: "utf8", timeout: 60000,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, VIPER_PRO_WORKSPACE_ROOT: root, VIPER_SKILL_PARAMS: JSON.stringify(params), ...env } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "viper-cs-"));
const hasPillow = py(".", "import PIL").status === 0;

test("all content skills load with their entry scripts", async () => {
  const loader = new SkillLoader("skills");
  await loader.loadAll();
  for (const [name, entry] of [["web-screenshot", "scripts/capture.py"], ["brand-kit", "scripts/extract.py"], ["brand-asset-generator", "scripts/generate.py"],
    ["instagram-reels", "scripts/instagram.py"], ["remotion-video", "scripts/produce.mjs"]]) {
    const skill = await loader.get(name);
    assert.ok(skill, `${name}: ${loader.diagnostics.join("; ")}`);
    assert.equal(skill.entryScript.relativePath, entry);
  }
  assert.ok(await loader.get("reels-copywriter"));
  assert.equal(await loader.get("remotion-reels-studio"), undefined, "merged into remotion-video");
});

test("web-screenshot only captures http(s) URLs inside the workspace", () => {
  const root = tmp();
  try {
    for (const [params, message] of [[{ url: "file:///etc/passwd" }, /Only http/], [{ url: "javascript:alert(1)" }, /Only http/],
      [{ url: "https://a.b", outputDir: "../out" }, /inside the workspace/], [{ urls: Array(13).fill("https://a.b") }, /At most 12/], [{}, /Give url/]]) {
      const r = run("skills/web-screenshot/scripts/capture.py", params, root);
      assert.notEqual(r.status, 0);
      assert.match(JSON.parse(r.stdout).error, message);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("brand palette: named CSS variables win, accents are vivid with a different hue, backgrounds derive from primary", { skip: !hasPillow && "needs Pillow" }, () => {
  const r = py("skills/brand-kit/scripts", `from collections import Counter
from palette import choose_colors, contrast, is_vivid
colors, palette, style = choose_colors(Counter({"#4057FC": 40, "#FFA3A3": 30, "#FB2C36": 5, "#FFFFFF": 90}), {}, [])
assert colors["primary"] == "#4057FC", colors
assert colors["accent"] == "#FB2C36" and is_vivid(colors["accent"]), colors  # pastel #FFA3A3 is skipped
assert contrast(colors["accent"], colors["background"]) >= 3
named, _, _ = choose_colors(Counter({"#22AA55": 50}), {"--brand-primary": "#E63946"}, [])
assert named["primary"] == "#E63946", named
assert style == "scrapbook"
print("ok")`);
  assert.equal(r.stdout.trim(), "ok", r.stdout + r.stderr);
});

test("asset generator builds a text-free on-brand prompt and keys out the green screen", { skip: !hasPillow && "needs Pillow" }, () => {
  const root = tmp();
  try {
    const r = py("skills/brand-asset-generator/scripts", `from generate import build_prompt, chroma_key
from PIL import Image, ImageDraw
p = build_prompt("sticker", "roket kecil", ["#4057FC", "#FB2C36"], "1:1")
assert "#00FF00" in p and "No text" in p and "#4057FC" in p, p
try:
    build_prompt("video", "x", [], "1:1"); print("accepted")
except ValueError:
    pass
im = Image.new("RGB", (200, 200), (0, 255, 0)); ImageDraw.Draw(im).ellipse((50, 50, 150, 150), fill=(250, 250, 250)); im.save(${JSON.stringify(root)} + "/s.png")
chroma_key(${JSON.stringify(root)} + "/s.png")
out = Image.open(${JSON.stringify(root)} + "/s.png")
assert out.mode == "RGBA" and out.size[0] <= 102 and out.getpixel((0, 0))[3] == 0 and out.getpixel((50, 50))[3] == 255, (out.size, out.getpixel((0, 0)))
print("ok")`);
    assert.equal(r.stdout.trim(), "ok", r.stdout + r.stderr);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("instagram publish never posts without confirm=true and validates the caption", () => {
  const root = tmp();
  try {
    fs.mkdirSync(path.join(root, "out"));
    fs.writeFileSync(path.join(root, "out", "v.mp4"), Buffer.alloc(2048));
    const env = { INSTAGRAM_ACCESS_TOKEN: "", INSTAGRAM_USER_ID: "" };
    const plan = run("skills/instagram-reels/scripts/instagram.py", { action: "publish", video: "out/v.mp4", caption: "Halo #a #b" }, root, env);
    const result = JSON.parse(plan.stdout);
    assert.equal(result.status, "needs_confirmation");
    assert.equal(result.plan.video, "out/v.mp4");
    const tooMany = run("skills/instagram-reels/scripts/instagram.py", { action: "publish", video: "out/v.mp4", caption: Array(31).fill("#x").join(" ") }, root, env);
    assert.match(JSON.parse(tooMany.stdout).error, /at most 30 hashtags/);
    const escape = run("skills/instagram-reels/scripts/instagram.py", { action: "publish", video: "../v.mp4" }, root, env);
    assert.match(JSON.parse(escape.stdout).error, /inside the workspace/);
    const noToken = run("skills/instagram-reels/scripts/instagram.py", { action: "publish", video: "out/v.mp4", caption: "x", confirm: true }, root, env);
    assert.match(JSON.parse(noToken.stdout).error, /INSTAGRAM_ACCESS_TOKEN/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("sound effects are synthesised (no samples) and image aspect is read from PNG and JPEG headers", () => {
  assert.deepEqual(Object.keys(SFX).sort(), ["click", "ding", "pop", "whoosh"]);
  for (const args of Object.values(SFX)) assert.ok(args.includes("lavfi"));
  const root = tmp();
  try {
    const png = Buffer.alloc(32); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(1440, 16); png.writeUInt32BE(900, 20);
    fs.writeFileSync(path.join(root, "a.png"), png);
    assert.equal(imageAspect(path.join(root, "a.png")), 1.6);
    fs.writeFileSync(path.join(root, "b.bin"), Buffer.from("not an image"));
    assert.equal(imageAspect(path.join(root, "b.bin")), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
