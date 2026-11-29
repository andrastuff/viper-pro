import os
from pathlib import Path

AUDIO_EXT = {".m4a", ".mp3", ".wav", ".mp4", ".webm", ".ogg", ".flac", ".aac", ".mov", ".mkv"}


def workspace_path(root, value):
    """Resolve value inside root; refuse anything that escapes it (.., absolute paths elsewhere, symlinks out)."""
    base = Path(root).resolve()
    target = (base / value).resolve()
    if target != base and base not in target.parents:
        raise ValueError("Path must stay inside the workspace")
    return target


def timestamp(seconds):
    seconds = max(0, int(seconds))
    return "%02d:%02d:%02d" % (seconds // 3600, seconds % 3600 // 60, seconds % 60)


def to_markdown(title, segments, language, duration):
    lines = ["# Transkrip: %s" % title, "", "- Bahasa: %s" % language, "- Durasi: %s" % timestamp(duration), "- Segmen: %d" % len(segments), ""]
    for seg in segments:
        text = seg["text"].strip()
        if text:
            lines.append("**[%s]** %s" % (timestamp(seg["start"]), text))
            lines.append("")
    return "\n".join(lines)
