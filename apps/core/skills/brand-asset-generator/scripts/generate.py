"""On-brand illustrations with Gemini image models: backgrounds, stickers and props (transparent PNG via a green screen),
illustrations. Colours come from a brand kit so every asset matches the video and the website."""
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent"
MODELS = ("gemini-3.1-flash-image", "gemini-2.5-flash-image", "gemini-3-pro-image")
KEY_GREEN = (0, 255, 0)
KINDS = {
    "background": "A full-bleed background scene for a {aspect} social video: {subject}. Leave calm empty space in the middle for text "
                  "and a screenshot. Top-down or straight-on view, soft natural shadows.",
    "sticker": "A single die-cut sticker: {subject}. Thick white outline, centred, nothing else in the frame, "
               "on a solid pure #00FF00 green background (flat, no gradient, no shadow on the background).",
    "prop": "A single isolated object seen from above for a desk flat-lay: {subject}. Centred, soft contact shadow only under the object, "
            "on a solid pure #00FF00 green background (flat, no gradient).",
    "illustration": "A spot illustration: {subject}. Friendly, simple, centred composition with generous margins.",
}
STYLE = ("Style: modern flat vector illustration, clean geometric shapes, subtle grain, crisp edges. Colour palette: {palette}. "
         "No text, no letters, no numbers, no logos, no watermark, no UI.")
ASPECTS = {"9:16", "16:9", "1:1", "4:5", "3:4", "4:3"}


def workspace_path(root, value):
    base = Path(root).resolve()
    target = (base / value).resolve()
    if target != base and base not in target.parents:
        raise ValueError("Path must stay inside the workspace")
    return target


def build_prompt(kind, subject, palette, aspect):
    if kind not in KINDS:
        raise ValueError("kind must be one of: %s" % ", ".join(KINDS))
    if not subject or len(subject) > 600:
        raise ValueError("subject is required (max 600 characters)")
    return KINDS[kind].format(subject=subject.strip(), aspect=aspect) + " " + STYLE.format(palette=", ".join(palette) or "bright blue, warm yellow, white")


def request_image(prompt, aspect, model):
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        raise RuntimeError("GEMINI_API_KEY is not available to skills (add it to VIPER_SKILL_ENV_ALLOWLIST)")
    body = {"contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": aspect}}}
    req = urllib.request.Request(API % model, data=json.dumps(body).encode(), headers={"content-type": "application/json", "x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=240) as response:
        parts = json.load(response)["candidates"][0]["content"]["parts"]
    images = [p["inlineData"] for p in parts if "inlineData" in p]
    if not images:
        raise RuntimeError("The model returned no image (prompt may have been refused)")
    return base64.b64decode(images[0]["data"])


def generate(prompt, aspect):
    """First model that answers; quota/overload moves on to the next model. Returns (bytes, model)."""
    errors = []
    for model in MODELS:
        for attempt in range(2):
            try:
                return request_image(prompt, aspect, model), model
            except urllib.error.HTTPError as error:
                detail = error.read()[:300].decode("utf-8", "replace")
                errors.append("%s HTTP %s" % (model, error.code))
                if error.code == 429 and "quota" in detail.lower():
                    break  # out of quota for this model: try the next one
                if error.code not in (500, 503, 504):
                    break
                time.sleep(3 * (attempt + 1))
    raise RuntimeError("No Gemini image model is available (%s). Image generation needs billing enabled in Google AI Studio." % "; ".join(errors))


def chroma_key(path, tolerance=110):
    """Green screen -> transparency with a soft edge and green spill removed; then trim to the subject."""
    from PIL import Image
    img = Image.open(path).convert("RGBA")
    out = []
    for r, g, b, a in img.getdata():
        greenness = g - max(r, b)
        if greenness > tolerance:
            out.append((r, g, b, 0))
            continue
        if greenness > tolerance * 0.45:
            alpha = int(255 * (tolerance - greenness) / (tolerance * 0.55))
            g = max(r, b)  # despill the fringe
            out.append((r, g, b, max(0, min(255, alpha))))
            continue
        out.append((r, g, b, a))
    img.putdata(out)
    box = img.getbbox()
    (img.crop(box) if box else img).save(path)


def main():
    params = json.loads(os.environ.get("VIPER_SKILL_PARAMS", "{}"))
    root = Path(os.environ.get("VIPER_PRO_WORKSPACE_ROOT") or os.getcwd()).resolve()
    kind = params.get("kind", "illustration")
    aspect = params.get("aspect") or ("9:16" if kind == "background" else "1:1")
    if aspect not in ASPECTS:
        raise ValueError("aspect must be one of: %s" % ", ".join(sorted(ASPECTS)))
    palette = list(params.get("palette") or [])
    if params.get("brandKit"):
        kit = json.loads(workspace_path(root, params["brandKit"]).read_text(encoding="utf-8"))
        palette = palette or [kit["colors"]["primary"], kit["colors"]["accent"], "#FFFFFF"]
    prompt = build_prompt(kind, params.get("subject", ""), palette, aspect)
    count = max(1, min(4, int(params.get("count") or 1)))
    out_dir = workspace_path(root, params.get("outputDir") or "input/assets")
    out_dir.mkdir(parents=True, exist_ok=True)
    name = (params.get("name") or kind).strip().replace("/", "-")[:40]
    files, used = [], None
    for i in range(count):
        data, used = generate(prompt, aspect)
        target = out_dir / ("%s-%d.png" % (name, i + 1))
        target.write_bytes(data)
        if kind in ("sticker", "prop"):
            chroma_key(target)
        files.append(str(target.relative_to(root)))
    return {"status": "success", "kind": kind, "model": used, "files": files, "transparent": kind in ("sticker", "prop"), "prompt": prompt}


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=True))
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)[:400]}))
        sys.exit(1)
