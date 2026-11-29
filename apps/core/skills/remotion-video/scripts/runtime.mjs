// Remotion runtime: the template installed once per template version in ~/.cache/viper-remotion/<hash>, local render and master.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function templateHash(templateDir) {
  const hash = crypto.createHash("sha256");
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(file);
    hash.update(path.relative(templateDir, file)); hash.update(fs.readFileSync(file));
  });
  walk(templateDir);
  return hash.digest("hex").slice(0, 12);
}

/** Installed runtime dir. First use installs ~250 npm packages and Chrome Headless Shell (~1-2 min, needs internet). */
export function ensureRuntime(templateDir) {
  const root = path.join(os.homedir(), ".cache", "viper-remotion");
  const dir = path.join(root, templateHash(templateDir));
  if (fs.existsSync(path.join(dir, ".ready"))) return dir;
  fs.mkdirSync(root, { recursive: true });
  const lock = `${dir}.lock`;
  for (let waited = 0; ; waited += 2000) {
    try { fs.mkdirSync(lock); break; } catch {
      if (fs.existsSync(path.join(dir, ".ready"))) return dir;
      if (waited > 900000) throw new Error("Another Remotion install is still running");
      sleep(2000);
    }
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.cpSync(templateDir, dir, { recursive: true });
    execFileSync("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: dir, stdio: "pipe", timeout: 900000 });
    execFileSync(path.join(dir, "node_modules", ".bin", "remotion"), ["browser", "ensure"], { cwd: dir, stdio: "pipe", timeout: 900000 });
    fs.writeFileSync(path.join(dir, ".ready"), new Date().toISOString());
    return dir;
  } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}

/** Copies the job's media into public/<job>/ (Remotion serves staticFile() from public/) and returns that folder. */
export function stageJob(runtimeDir, job, files) {
  const dir = path.join(runtimeDir, "public", job);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, source] of Object.entries(files)) fs.copyFileSync(source, path.join(dir, name));
  return dir;
}

export function renderArgs(propsFile, output, size) {
  const big = size[0] * size[1] > 2560 * 1440;
  return ["render", "src/index.jsx", "Main", output, `--props=${propsFile}`, "--codec=h264", `--crf=${big ? 20 : 17}`,
    "--audio-codec=aac", "--audio-bitrate=192k", "--pixel-format=yuv420p", "--log=error"];
}

export function renderLocal(runtimeDir, propsFile, output, size) {
  const done = spawnSync(path.join(runtimeDir, "node_modules", ".bin", "remotion"), renderArgs(propsFile, output, size),
    { cwd: runtimeDir, encoding: "utf8", timeout: 1700000, maxBuffer: 32 * 1024 * 1024 });
  if (done.status !== 0) throw new Error(`Remotion render failed: ${(done.stderr || done.stdout || String(done.error)).trim().slice(-600)}`);
}

/** Platform loudness (-14 LUFS, true peak -1.5 dB) without touching the picture; +faststart for web/WhatsApp playback. */
export function master(input, output, loudness = -14) {
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", input, "-af", `loudnorm=I=${loudness}:TP=-1.5:LRA=11,aresample=48000`,
    "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output], { timeout: 900000 });
}

export function thumbnail(video, seconds, output) {
  execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", seconds.toFixed(2), "-i", video, "-frames:v", "1", "-q:v", "2", output]);
}

export function mediaSeconds(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  return Number(out.trim());
}

/**
 * Sound effects synthesised with ffmpeg (math, not samples: nothing to license). Cached per version in ~/.cache/viper-remotion/sfx.
 * whoosh = band-limited pink noise swell (transitions); pop = falling blip (items appearing); click = UI tick; ding = soft chime (CTA).
 */
export const SFX = {
  whoosh: ["-f", "lavfi", "-i", "anoisesrc=d=0.7:c=pink:a=0.5", "-af", "highpass=f=250,lowpass=f=3800,afade=t=in:d=0.35,afade=t=out:st=0.35:d=0.35,volume=4.5"],
  pop: ["-f", "lavfi", "-i", "aevalsrc='0.7*sin(2*PI*(520+1500*exp(-t*38))*t)*exp(-t*26)':d=0.16:s=48000"],
  click: ["-f", "lavfi", "-i", "aevalsrc='0.8*sin(2*PI*2600*t)*exp(-t*140)+0.3*sin(2*PI*900*t)*exp(-t*90)':d=0.06:s=48000"],
  ding: ["-f", "lavfi", "-i", "aevalsrc='0.35*(sin(2*PI*1318.5*t)+0.6*sin(2*PI*1975.5*t)+0.3*sin(2*PI*2637*t))*exp(-t*3.5)':d=1.3:s=48000"],
};

export function ensureSfx(version = "v2") {
  const dir = path.join(os.homedir(), ".cache", "viper-remotion", "sfx", version);
  fs.mkdirSync(dir, { recursive: true });
  const files = {};
  for (const [name, args] of Object.entries(SFX)) {
    const file = path.join(dir, `${name}.wav`);
    if (!fs.existsSync(file)) execFileSync("ffmpeg", ["-y", "-v", "error", ...args, "-ac", "2", "-ar", "48000", file], { timeout: 60000 });
    files[name] = file;
  }
  return files;
}
