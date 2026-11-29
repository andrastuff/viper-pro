"""Shared helpers: workspace paths, output formats, brand colours, fonts and ffmpeg/ffprobe calls."""
import json
import os
import re
import subprocess
from pathlib import Path

FORMATS = {
    "landscape-1080p": (1920, 1080),
    "landscape-1440p": (2560, 1440),
    "landscape-4k": (3840, 2160),
    "vertical-1080p": (1080, 1920),
    "vertical-4k": (2160, 3840),
    "square-1080p": (1080, 1080),
}

DEFAULT_BRAND = {
    "background": "#0B1324",
    "background2": "#13284B",
    "primary": "#2F6BFF",
    "accent": "#F5B700",
    "text": "#FFFFFF",
    "muted": "#AFC0DA",
}

# Bold/medium/regular faces per family; the first file that exists wins (macOS first, then common Linux paths).
FONT_CANDIDATES = {
    "bold": [("/System/Library/Fonts/Avenir Next.ttc", 0), ("/System/Library/Fonts/HelveticaNeue.ttc", 1),
             ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 0)],
    "medium": [("/System/Library/Fonts/Avenir Next.ttc", 5), ("/System/Library/Fonts/HelveticaNeue.ttc", 10),
               ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 0)],
    "regular": [("/System/Library/Fonts/Avenir Next.ttc", 7), ("/System/Library/Fonts/HelveticaNeue.ttc", 0),
                ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 0)],
}


def workspace_path(root, value):
    """Resolve value inside root; refuse anything that escapes it (.., absolute paths elsewhere, symlinks out)."""
    base = Path(root).resolve()
    target = (base / value).resolve()
    if target != base and base not in target.parents:
        raise ValueError("Path must stay inside the workspace")
    return target


def slugify(text, fallback="video"):
    slug = re.sub(r"[^A-Za-z0-9]+", "-", text or "").strip("-")[:60]
    return slug or fallback


def hex_rgb(value, fallback="#FFFFFF"):
    raw = (value or fallback).lstrip("#")
    if not re.fullmatch(r"[0-9A-Fa-f]{6}", raw):
        raw = fallback.lstrip("#")
    return tuple(int(raw[i:i + 2], 16) for i in (0, 2, 4))


def brand_colors(brand):
    merged = dict(DEFAULT_BRAND)
    merged.update({k: v for k, v in (brand or {}).items() if k in DEFAULT_BRAND and isinstance(v, str)})
    return {k: hex_rgb(v, DEFAULT_BRAND[k]) for k, v in merged.items()}


def font_path(weight, custom=None):
    """(path, index) for a weight; a brand font file (workspace path, already resolved) overrides every weight."""
    if custom and Path(custom).is_file():
        return str(custom), 0
    for path, index in FONT_CANDIDATES[weight]:
        if Path(path).is_file():
            return path, index
    return None, 0


def run(cmd, timeout=1800):
    """Run ffmpeg/ffprobe; raise with the tail of stderr so the agent can see what failed."""
    done = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if done.returncode != 0:
        raise RuntimeError("%s failed: %s" % (Path(cmd[0]).name, done.stderr.strip()[-600:]))
    return done.stdout


def media_duration(path):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)], timeout=60)
    return float(json.loads(out)["format"]["duration"])


def env_key(name):
    value = os.environ.get(name, "").strip()
    return value or None
