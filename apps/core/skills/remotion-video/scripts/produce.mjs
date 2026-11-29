// Viper remotion-video: storyboard -> Gemini narration -> Remotion (React) render -> -14 LUFS master, SRT and thumbnail.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMATS, imageAspect, resolveFormat, sceneCues, slugify, toSrt, totalFrames, workspacePath } from "./timeline.mjs";
import { narrateAll } from "./tts.mjs";
import { ensureRuntime, ensureSfx, master, mediaSeconds, renderLocal, stageJob, thumbnail } from "./runtime.mjs";
import { renderOnGithub, renderRepo } from "./remote.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.join(HERE, "..", "template");
const MAX_SCENES = 40;
const MAX_NARRATION = 1500;
const VISUALS = new Set(["title", "stat", "bullets", "quote", "image", "chart", "cta", "walkthrough", "kinetic"]);
const STYLES = new Set(["corporate", "scrapbook"]);

function loadConfig(params, root) {
  let config = {};
  if (params.storyboard) {
    const file = workspacePath(root, params.storyboard);
    if (!fs.existsSync(file)) throw new Error("Storyboard not found in workspace");
    config = JSON.parse(fs.readFileSync(file, "utf8"));
  }
  for (const [key, value] of Object.entries(params)) if (key !== "storyboard" && value !== undefined && value !== null) config[key] = value;
  const scenes = config.scenes ?? [];
  if (scenes.length < 1 || scenes.length > MAX_SCENES) throw new Error(`Storyboard needs 1-${MAX_SCENES} scenes`);
  scenes.forEach((scene, i) => {
    if (String(scene.narration ?? "").length > MAX_NARRATION) throw new Error(`Scene ${i + 1} narration is over ${MAX_NARRATION} characters; split it`);
    const type = scene.visual?.type ?? "title";
    if (!VISUALS.has(type)) throw new Error(`Scene ${i + 1}: unknown visual type '${type}' (${[...VISUALS].join(", ")})`);
  });
  if (config.brandKit) {
    const kit = JSON.parse(fs.readFileSync(workspacePath(root, config.brandKit), "utf8"));
    config.brand = { ...kit.colors, ...(kit.logo ? { logo: kit.logo } : {}), ...(config.brand ?? {}) };
    config.footer ??= kit.domain ?? kit.name;
    config.style ??= kit.style;
  }
  config.style = config.style ?? "corporate";
  if (!STYLES.has(config.style)) throw new Error(`style must be one of: ${[...STYLES].join(", ")}`);
  config.format = resolveFormat(config.format);
  config.fps = Number(config.fps ?? 30);
  if (![24, 25, 30, 60].includes(config.fps)) throw new Error("fps must be 24, 25, 30 or 60");
  return config;
}

/** Copies every file the props reference into one media map {publicName: absoluteSource}. */
function collectMedia(config, root, narration) {
  const media = {};
  const add = (name, source) => { media[name] = source; return name; };
  const fromWorkspace = (value, label) => {
    const file = workspacePath(root, value);
    if (!fs.existsSync(file)) throw new Error(`${label} not found in workspace: ${value}`);
    return file;
  };
  const brand = config.brand ?? {};
  const logo = brand.logo ? add(`logo${path.extname(brand.logo).toLowerCase()}`, fromWorkspace(brand.logo, "Logo")) : null;
  const music = config.music ? add(`music${path.extname(config.music).toLowerCase()}`, fromWorkspace(config.music, "Music")) : null;
  const images = {};
  const extras = {};
  config.scenes.forEach((scene, i) => {
    const visual = scene.visual ?? {};
    if (visual.type === "image" || visual.type === "walkthrough") {
      images[i] = add(`img-${i}${path.extname(visual.path ?? "").toLowerCase()}`, fromWorkspace(visual.path, `Scene ${i + 1} image`));
    }
    // Any scene may carry a screenshot (scrapbook: taped on the left page) through visual.image.
    if (visual.image) extras[i] = add(`shot-${i}${path.extname(visual.image).toLowerCase()}`, fromWorkspace(visual.image, `Scene ${i + 1} screenshot`));
  });
  const backdrop = config.backdrop ? add(`backdrop${path.extname(config.backdrop).toLowerCase()}`, fromWorkspace(config.backdrop, "Backdrop")) : null;
  const decor = (config.decor ?? []).slice(0, 8).map((item, k) => ({ ...item,
    src: add(`decor-${k}${path.extname(item.path ?? "").toLowerCase()}`, fromWorkspace(item.path, `Decor ${k + 1}`)) }));
  const sfx = config.sfx === false ? {} : Object.fromEntries(Object.entries(ensureSfx()).map(([name, file]) => [name, add(`sfx-${name}.wav`, file)]));
  const voices = Object.fromEntries(Object.entries(narration).map(([i, file]) => [i, add(`voice-${i}.wav`, file)]));
  return { media, logo, music, images, extras, voices, sfx, backdrop, decor };
}

function buildProps(config, job, size, assets, seconds) {
  const fps = config.fps;
  const vertical = size[1] > size[0];
  const transitionFrames = config.scenes.length > 1 ? Math.round(Number(config.transitionDuration ?? 0.5) * fps) : 0;
  const lead = Math.round(0.4 * fps);
  const tail = Math.round(0.5 * fps);
  const scenes = config.scenes.map((scene, i) => {
    const voiceFrames = assets.voices[i] ? Math.ceil(seconds[i] * fps) : 0;
    const base = voiceFrames ? lead + voiceFrames + tail : Math.round(Number(scene.duration ?? 3.5) * fps);
    const durationInFrames = Math.max(base, Math.round(Number(scene.minDuration ?? 0) * fps)) + transitionFrames;
    const visual = { ...(scene.visual ?? { type: "title", heading: config.title ?? "" }) };
    if (assets.images[i]) {
      visual.src = `${job}/${assets.images[i]}`;
      visual.aspect ??= imageAspect(assets.media[assets.images[i]]);
      delete visual.path;
    }
    if (assets.extras[i]) { visual.imageSrc = `${job}/${assets.extras[i]}`; delete visual.image; }
    return { durationInFrames, transition: scene.transition ?? config.transition ?? "fade", visual,
      audio: assets.voices[i] ? `${job}/${assets.voices[i]}` : null, voiceFrom: lead, voiceFrames, narration: String(scene.narration ?? ""),
      cues: voiceFrames && config.captions !== "off" ? sceneCues(scene.captionText ?? scene.narration, lead, voiceFrames, vertical ? 34 : 56) : [] };
  });
  const brand = Object.fromEntries(Object.entries(config.brand ?? {}).filter(([k, v]) => k !== "logo" && /^#[0-9A-Fa-f]{6}$/.test(String(v))));
  return { width: size[0], height: size[1], fps, transitionFrames, footer: config.footer ?? config.title ?? "", captions: config.captions ?? "karaoke",
    musicVolume: Number(config.musicVolume ?? 0.16), brand, logo: assets.logo ? `${job}/${assets.logo}` : null,
    music: assets.music ? `${job}/${assets.music}` : null, style: config.style,
    backdrop: assets.backdrop ? `${job}/${assets.backdrop}` : null,
    decor: assets.decor.map(({ src, x = 0, y = 0, width = 0.2, rotate = 0 }) => ({ src: `${job}/${src}`, x: Number(x), y: Number(y), width: Number(width), rotate: Number(rotate) })),
    sfx: Object.fromEntries(Object.entries(assets.sfx).map(([name, file]) => [name, `${job}/${file}`])), scenes };
}

async function render(config, runtimeDir, job, propsFile, size, workDir) {
  const where = config.renderOn || (process.env.VIPER_VIDEO_RENDER_REPO?.trim() ? "github" : "local");
  if (where !== "github") {
    const raw = path.join(workDir, "raw.mp4");
    renderLocal(runtimeDir, propsFile, raw, size);
    return { raw, info: { renderedOn: "local" } };
  }
  const repo = renderRepo(config);
  const result = await renderOnGithub({ runtimeDir, job, propsFile, size, repo, outDir: path.join(workDir, "remote") });
  return { raw: result.video, info: { renderedOn: "github", githubRun: result.url, remoteSeconds: result.seconds } };
}

async function main() {
  const params = JSON.parse(process.env.VIPER_SKILL_PARAMS || "{}");
  const root = fs.realpathSync(process.env.VIPER_PRO_WORKSPACE_ROOT || process.cwd());
  const config = loadConfig(params, root);
  const size = FORMATS[config.format];
  const slug = slugify(config.title);
  const out = workspacePath(root, config.output || `output/video/${slug}.mp4`);
  fs.mkdirSync(path.dirname(out), { recursive: true });

  const tts = { voice: config.voice || "Kore", model: config.ttsModel || "gemini-3.8-flash-tts", fallback: config.ttsFallback !== false,
    style: config.voiceStyle || "energik namun profesional, jelas, tempo sedang, seperti presenter iklan teknologi; bahasa Indonesia" };
  const narration = await narrateAll(config.scenes, tts, path.join(root, ".viper-cache", "tts"));
  const seconds = Object.fromEntries(Object.entries(narration.files).map(([i, file]) => [i, mediaSeconds(file)]));

  const job = `${slug}-${Date.now()}`;
  const workDir = path.join(root, ".viper-cache", "remotion", job);
  fs.mkdirSync(workDir, { recursive: true });
  const assets = collectMedia(config, root, narration.files);
  const props = buildProps(config, job, size, assets, seconds);
  const propsFile = path.join(workDir, "props.json");
  fs.writeFileSync(propsFile, JSON.stringify(props));

  const runtimeDir = ensureRuntime(TEMPLATE);
  const publicDir = stageJob(runtimeDir, job, assets.media);
  try {
    const { raw, info } = await render(config, runtimeDir, job, propsFile, size, workDir);
    master(raw, out, Number(config.loudness ?? -14));
    const fps = config.fps;
    const total = totalFrames(props.scenes, props.transitionFrames) / fps;
    const thumb = out.replace(/\.mp4$/i, "") + ".jpg";
    thumbnail(out, Math.min(total - 0.1, (props.scenes[0].durationInFrames / fps) * 0.7), thumb);
    let srt = null;
    if (props.captions !== "off") { srt = out.replace(/\.mp4$/i, "") + ".srt"; fs.writeFileSync(srt, toSrt(props.scenes, props.transitionFrames, fps)); }
    const rel = (file) => path.relative(root, file);
    return { status: "success", engine: "remotion", video: rel(out), thumbnail: rel(thumb), subtitles: srt && rel(srt),
      durationSeconds: Math.round(total * 10) / 10, resolution: `${size[0]}x${size[1]}`, fps, style: config.style, scenes: props.scenes.length,
      sizeMB: Math.round(fs.statSync(out).size / 1e5) / 10, voice: tts.voice, ttsModel: narration.model,
      tts: narration.model ? [{ "macos-say": "say", "edge-neural": "edge" }[narration.model] ?? "gemini"] : [], warnings: narration.warnings, ...info };
  } finally {
    fs.rmSync(publicDir, { recursive: true, force: true });
    if (!config.keepWork) fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().then((result) => console.log(JSON.stringify(result)), (error) => {
  console.log(JSON.stringify({ status: "error", error: String(error?.message ?? error).slice(0, 400) }));
  process.exitCode = 1;
});
