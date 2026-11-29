import json
import os
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from formatting import AUDIO_EXT, workspace_path, to_markdown


def main():
    params = json.loads(os.environ.get("VIPER_SKILL_PARAMS", "{}"))
    root = os.environ.get("VIPER_PRO_WORKSPACE_ROOT") or os.getcwd()
    source = workspace_path(root, params.get("audioFile", ""))
    if not source.is_file():
        raise ValueError("Audio file not found in workspace")
    if source.suffix.lower() not in AUDIO_EXT:
        raise ValueError("Unsupported file type: %s" % source.suffix)
    out_dir = workspace_path(root, params.get("outputDir") or "output/transcripts")
    out_dir.mkdir(parents=True, exist_ok=True)

    from faster_whisper import WhisperModel  # imported late so formatting tests need no model stack
    language = params.get("language", "id")
    model = WhisperModel(params.get("model", "small"), device="cpu", compute_type="int8")
    iterator, info = model.transcribe(str(source), language=None if language == "auto" else language, vad_filter=True)
    segments = [{"start": s.start, "end": s.end, "text": s.text} for s in iterator]

    detected = info.language
    md_path, json_path = out_dir / (source.stem + ".md"), out_dir / (source.stem + ".json")
    md_path.write_text(to_markdown(source.name, segments, detected, info.duration), encoding="utf-8")
    json_path.write_text(json.dumps({"language": detected, "duration": info.duration, "segments": segments}, ensure_ascii=False), encoding="utf-8")
    text = " ".join(s["text"].strip() for s in segments)
    return {"status": "success", "language": detected, "durationSeconds": round(info.duration, 1), "segments": len(segments),
            "transcript": str(md_path.relative_to(Path(root).resolve())), "json": str(json_path.relative_to(Path(root).resolve())),
            "preview": text[:500]}


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=True, allow_nan=False))
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)[:256]}))
        sys.exit(1)
