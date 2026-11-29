import json
import os
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import FORMATS, brand_colors, media_duration, resolve_format, slugify, workspace_path  # noqa: E402

LEAD, TAIL = 0.45, 0.55
MAX_SCENES, MAX_NARRATION = 40, 1500


def load_config(params, root):
    """Storyboard file (JSON) merged with direct parameters; parameters win."""
    config = {}
    if params.get("storyboard"):
        path = workspace_path(root, params["storyboard"])
        if not path.is_file():
            raise ValueError("Storyboard not found in workspace")
        config = json.loads(path.read_text(encoding="utf-8"))
    config.update({k: v for k, v in params.items() if k != "storyboard" and v is not None})
    scenes = config.get("scenes") or []
    if not 1 <= len(scenes) <= MAX_SCENES:
        raise ValueError("Storyboard needs 1-%d scenes" % MAX_SCENES)
    for i, scene in enumerate(scenes):
        if len(str(scene.get("narration", ""))) > MAX_NARRATION:
            raise ValueError("Scene %d narration is over %d characters; split it" % (i + 1, MAX_NARRATION))
    config["format"] = resolve_format(config.get("format"))
    return config


def tts_settings(config):
    return {"voice": config.get("voice") or "Kore", "model": config.get("ttsModel") or "gemini-3.8-flash-tts",
            "style": config.get("voiceStyle") or "profesional, hangat, jelas, tempo sedang, seperti presenter berita bisnis; bahasa Indonesia",
            "fallback": config.get("ttsFallback", True)}


TTS_FALLBACK_MODELS = ("gemini-3.8-flash-lite-tts",)  # separate quota from the flash model; same voices


def narrate_all(scenes, cfg, cache_dir):
    """Every scene from ONE engine/model (one video, one narrator): the chosen Gemini model, then the next Gemini TTS
    model when it is out of quota, then (if allowed) the offline macOS voice."""
    from tts import narrate, short_error
    jobs = {i: s["narration"].strip() for i, s in enumerate(scenes) if str(s.get("narration", "")).strip()}

    def run_all(engine, model):
        settings = dict(cfg, model=model)
        with ThreadPoolExecutor(max_workers=4 if engine == "gemini" else 2) as pool:
            futures = {i: pool.submit(narrate, text, settings, cache_dir, engine) for i, text in jobs.items()}
        return {i: f.result() for i, f in futures.items()}

    errors = []
    for model in dict.fromkeys((cfg["model"], *TTS_FALLBACK_MODELS)):
        try:
            result = run_all("gemini", model)
            if model != cfg["model"]:
                cfg["warnings"] = ["%s gagal (%s); narasi memakai %s." % (cfg["model"], errors[0], model)]
            cfg["usedModel"] = model
            return result
        except Exception as error:  # noqa: BLE001 - quota/network: try the next model
            errors.append(short_error(error))
    if not cfg.get("fallback", True):
        raise RuntimeError("Gemini TTS failed: %s" % "; ".join(errors))
    try:
        result = run_all("edge", cfg["model"])
        cfg["warnings"] = ["Gemini TTS gagal (%s); seluruh narasi memakai suara Edge neural Indonesia." % errors[-1]]
        cfg["usedModel"] = "edge-neural"
        return result
    except Exception as error:  # noqa: BLE001 - offline or edge-tts missing: last resort below
        errors.append(str(error)[:160])
    cfg["warnings"] = ["Gemini dan Edge TTS gagal (%s); seluruh narasi memakai suara offline macOS." % errors[-1]]
    cfg["usedModel"] = "macos-say"
    return run_all("say", cfg["model"])


def scene_durations(scenes, audio, xfade):
    durations, spoken = [], []
    for i, scene in enumerate(scenes):
        talk = media_duration(audio[i][0]) if i in audio else 0.0
        base = LEAD + talk + TAIL if talk else float(scene.get("duration") or 3.5)
        durations.append(round(max(base, float(scene.get("minDuration") or 0)) + xfade, 3))
        spoken.append(talk)
    return durations, spoken


def load_assets(config, root):
    from PIL import Image
    brand = config.get("brand") or {}
    logo = Image.open(workspace_path(root, brand["logo"])).convert("RGBA") if brand.get("logo") else None
    font = workspace_path(root, brand["font"]) if brand.get("font") else None
    photos = {}
    for i, scene in enumerate(config["scenes"]):
        visual = scene.get("visual") or {}
        if visual.get("type") == "image":
            path = workspace_path(root, visual.get("path", ""))
            if not path.is_file():
                raise ValueError("Scene %d image not found in workspace" % (i + 1))
            photos[i] = Image.open(path).convert("RGB")
    return brand, logo, font, photos


def prepare_scenes(config, root, work, size, audio, durations, spoken):
    """Draw every frame and subtitle cue and copy the narration into `work`; returns plan entries (relative paths) and cues."""
    from cards import Canvas, scene_frame, subtitle_overlay
    from subtitles import MAX_CHARS, timed_cues
    brand, logo, font, photos = load_assets(config, root)
    cv = Canvas(size, brand_colors(brand), font)
    burn = config.get("subtitles", "burn") == "burn"
    max_chars = MAX_CHARS["vertical" if size[1] > size[0] else "landscape"]
    footer = config.get("footer", config.get("title", ""))
    scenes = config["scenes"]

    def one(i):
        scene = scenes[i]
        visual = scene.get("visual") or {"type": "title", "heading": scene.get("title", "")}
        frame, moving = scene_frame(cv, visual, footer, i, len(scenes), logo, photos.get(i))
        frame.convert("RGB").save(work / ("scene-%02d.png" % i))
        cues = timed_cues(scene["narration"], LEAD, spoken[i], max_chars) if i in audio else []
        overlays = []
        for k, (start, end, text) in enumerate(cues if burn else []):
            subtitle_overlay(cv, text).save(work / ("cue-%02d-%02d.png" % (i, k)))
            overlays.append(["cue-%02d-%02d.png" % (i, k), start, end])
        voice = None
        if i in audio:
            voice = "voice-%02d.wav" % i
            shutil.copyfile(audio[i][0], work / voice)
        entry = {"frame": "scene-%02d.png" % i, "motion": visual.get("motion", "zoom-in") if moving else "none",
                 "audio": voice, "cues": overlays, "duration": durations[i], "clip": "clip-%02d.mkv" % i}
        return entry, cues

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(one, range(len(scenes))))
    return [entry for entry, _ in results], [cues for _, cues in results]


def write_plan(config, root, work, size, entries, durations, xfade):
    music = None
    if config.get("music"):
        source = workspace_path(root, config["music"])
        music = "music" + source.suffix.lower()
        shutil.copyfile(source, work / music)
    plan = {"lead": LEAD, "xfade": xfade, "scenes": entries, "output": "video.mp4", "thumbAt": durations[0] * 0.6,
            "transitions": [s.get("transition") or config.get("transition") or "fade" for s in config["scenes"]],
            "opts": {"fps": config["fps"], "size": list(size), "codec": config.get("codec", "h264"),
                     "loudness": config.get("loudness", -14), "musicVolume": float(config.get("musicVolume") or 0.16), "music": music}}
    (work / "plan.json").write_text(json.dumps(plan), encoding="utf-8")
    return plan


def render_plan(config, work):
    """Encode locally, or on GitHub Actions when renderOn is "github" (the laptop only draws frames and narration)."""
    where = config.get("renderOn") or ("github" if os.environ.get("VIPER_VIDEO_RENDER_REPO", "").strip() else "local")
    if where != "github":
        from plan import execute
        video, _ = execute(work)
        return video, {"renderedOn": "local"}
    from remote import render_on_github, render_repo
    repo = render_repo(config)
    video, url, seconds = render_on_github(work, repo, "video-render-%s" % slugify(work.name).lower()[:30])
    return video, {"renderedOn": "github", "githubRun": url, "remoteSeconds": seconds}


def main():
    params = json.loads(os.environ.get("VIPER_SKILL_PARAMS", "{}"))
    root = Path(os.environ.get("VIPER_PRO_WORKSPACE_ROOT") or os.getcwd()).resolve()
    config = load_config(params, root)
    from render import offsets
    from subtitles import to_srt
    size = FORMATS[config["format"]]
    config["fps"] = int(config.get("fps") or 30)
    if config["fps"] not in (24, 25, 30, 60):
        raise ValueError("fps must be 24, 25, 30 or 60")
    slug = slugify(config.get("title"))
    out = workspace_path(root, config.get("output") or "output/video/%s.mp4" % slug)
    out.parent.mkdir(parents=True, exist_ok=True)
    work = root / ".viper-cache" / "video" / ("%s-%d" % (slug, int(time.time())))
    work.mkdir(parents=True)

    cfg = tts_settings(config)
    audio = narrate_all(config["scenes"], cfg, root / ".viper-cache" / "tts")
    xfade = float(config.get("transitionDuration") or 0.6) if len(config["scenes"]) > 1 else 0.0
    durations, spoken = scene_durations(config["scenes"], audio, xfade)
    entries, cues = prepare_scenes(config, root, work, size, audio, durations, spoken)
    write_plan(config, root, work, size, entries, durations, xfade)
    try:
        video, where = render_plan(config, work)
        shutil.move(str(video), out)
        thumb = out.with_suffix(".jpg")
        shutil.move(str(video.with_suffix(".jpg")), thumb)
    finally:
        if not config.get("keepWork"):
            shutil.rmtree(work, ignore_errors=True)

    starts = offsets(durations, xfade)
    timeline = [(a + starts[i], b + starts[i], text) for i, scene_cues in enumerate(cues) for a, b, text in scene_cues]
    srt = out.with_suffix(".srt")
    if config.get("subtitles", "burn") != "off":
        srt.write_text(to_srt(timeline), encoding="utf-8")
    total = sum(durations) - xfade * (len(durations) - 1)
    rel = lambda p: str(p.relative_to(root))  # noqa: E731
    return {"status": "success", "video": rel(out), "thumbnail": rel(thumb),
            "subtitles": rel(srt) if srt.exists() else None, "durationSeconds": round(total, 1),
            "resolution": "%dx%d" % size, "fps": config["fps"], "codec": config.get("codec", "h264"), "scenes": len(entries),
            "sizeMB": round(out.stat().st_size / 1e6, 1), "voice": cfg["voice"], "ttsModel": cfg.get("usedModel"),
            "tts": sorted({engine for _, engine in audio.values()}), "warnings": cfg.get("warnings", [])[:5], **where}


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=True, allow_nan=False))
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)[:400]}))
        sys.exit(1)
