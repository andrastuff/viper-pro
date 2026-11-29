"""Executes a render plan folder (plan.json + frames, cues, narration): here, or on a GitHub Actions runner with only
python3 and ffmpeg (no Pillow, no network, no secrets). Usage: python3 plan.py <folder> [parallel-scenes]."""
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from render import master, scene_clip, thumbnail  # noqa: E402


def _inside(folder, name):
    """Plan paths are bare file names inside the folder; anything else is refused."""
    target = (folder / name).resolve()
    if target.parent != folder.resolve():
        raise ValueError("Plan path escapes the render folder: %s" % name)
    return target


def execute(folder, workers=2):
    folder = Path(folder)
    plan = json.loads((folder / "plan.json").read_text(encoding="utf-8"))
    opts = dict(plan["opts"])
    opts["size"] = tuple(opts["size"])
    if opts.get("music"):
        opts["music"] = _inside(folder, opts["music"])

    def one(item):
        clip = _inside(folder, item["clip"])
        cues = [(_inside(folder, png), start, end) for png, start, end in item["cues"]]
        audio = _inside(folder, item["audio"]) if item.get("audio") else None
        scene_clip(_inside(folder, item["frame"]), item["motion"], audio, cues, item["duration"], opts["fps"], opts["size"], plan["lead"], clip)
        return clip

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        clips = list(pool.map(one, plan["scenes"]))
    out = _inside(folder, plan["output"])
    total = master(clips, [s["duration"] for s in plan["scenes"]], plan["transitions"], plan["xfade"], opts, out)
    thumbnail(out, min(total - 0.1, plan["thumbAt"]), out.with_suffix(".jpg"))
    for clip in clips:
        clip.unlink(missing_ok=True)
    return out, total


if __name__ == "__main__":
    video, seconds = execute(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 2)
    print(json.dumps({"video": str(video), "durationSeconds": round(seconds, 1)}))
