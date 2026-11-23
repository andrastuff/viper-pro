import asyncio
import json
import os
import re
import sys
import tempfile
from pathlib import Path
from uuid import uuid4
sys.path.insert(0, str(Path(__file__).resolve().parent))
from styles import THEMES
from frames import Scene
from speech import speech, audio_duration
from encoder import encode
import imageio_ffmpeg


def parameters(value):
    text = value.get("text", "").strip()
    title = value.get("title", "").strip()
    if not text or len(text) > 2000 or len(title) > 160:
        raise ValueError("Provide text (1-2000 characters) and title up to 160 characters")
    if value.get("theme", "clean_dark") not in THEMES or value.get("aspect_ratio", "9:16") not in ["9:16", "16:9", "1:1"]:
        raise ValueError("Unsupported theme or aspect ratio")
    if not re.fullmatch(r"[+-](?:[0-9]|[1-4][0-9]|50)%", value.get("rate", "+0%")):
        raise ValueError("Speech rate must be between -50% and +50%")
    for color in value.get("palette", {}).values():
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            raise ValueError("Palette colors must use #RRGGBB")
    if len(value.get("scenes", [])) > 12:
        raise ValueError("At most 12 slideshow scenes")
    return {**value, "text": text, "title": title}


def workspace_path(relative):
    root = Path(os.environ.get("VIPER_PRO_WORKSPACE_ROOT", ".")).resolve(strict=True)
    result = (root / relative).resolve()
    if not result.is_relative_to(root):
        raise ValueError("Path is outside the workspace")
    return root, result


def render(params, audio, sentences):
    root, directory = workspace_path("output/videos")
    directory.mkdir(parents=True, exist_ok=True)
    identity = uuid4().hex
    temporary = directory / f".viper-{identity}.partial.mp4"
    final = directory / f"video_{identity}.mp4"
    executable = imageio_ffmpeg.get_ffmpeg_exe()
    duration = audio_duration(audio, executable)
    sizes = {"9:16": (720, 1280), "16:9": (1280, 720), "1:1": (720, 720)}
    scene = Scene(params, sentences or [{"start": 0, "end": duration, "text": params["text"]}], sizes[params.get("aspect_ratio", "9:16")], duration)
    try:
        encode(executable, scene, audio, temporary, duration)
        if temporary.stat().st_size >= 134217728:
            raise ValueError("Video exceeds artifact size limit")
        temporary.replace(final)
    finally:
        temporary.unlink(missing_ok=True)
    return {"status": "success", "title": params["title"], "durationSeconds": round(duration, 2),
            "voice": params.get("voice", "id-ID-ArdiNeural"), "captionTiming": "provider" if sentences else "full-text",
            "artifact": {"kind": "viper_artifact_v1", "path": final.relative_to(root).as_posix(), "mediaType": "video/mp4", "sizeBytes": final.stat().st_size}}


def main():
    params = parameters(json.loads(os.environ.get("VIPER_SKILL_PARAMS", "{}")))
    _, cache = workspace_path(".viper-cache/video")
    cache.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="viper-", dir=cache) as temporary:
        audio = Path(temporary) / "speech.mp3"
        sentences = asyncio.run(speech(params["text"], params.get("voice", "id-ID-ArdiNeural"), params.get("rate", "+0%"), audio))
        return render(params, audio, sentences)


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=True, allow_nan=False))
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)[:256]}, ensure_ascii=True))
        sys.exit(1)
