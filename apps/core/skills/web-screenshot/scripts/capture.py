"""Real screenshots of web pages with headless Chrome (desktop and/or phone, retina), blank/error detection, trimmed full-page
captures and optional browser/phone mockup frames on a transparent background."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mockup import browser_frame, phone_frame  # noqa: E402

CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
]
DEVICES = {
    # name: (css width, css height, scale, mobile user agent)
    "desktop": (1440, 900, 2, False),
    "mobile": (390, 844, 3, True),
}
MOBILE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
             "Version/18.0 Mobile/15E148 Safari/604.1")
MAX_URLS = 12


def workspace_path(root, value):
    base = Path(root).resolve()
    target = (base / value).resolve()
    if target != base and base not in target.parents:
        raise ValueError("Path must stay inside the workspace")
    return target


def chrome_binary():
    for candidate in CHROME_CANDIDATES:
        if Path(candidate).is_file():
            return candidate
    for name in ("google-chrome", "chromium", "chromium-browser", "chrome"):
        found = shutil.which(name)
        if found:
            return found
    cache = Path.home() / ".cache" / "viper-remotion"
    shells = sorted(cache.glob("*/node_modules/.remotion/chrome-headless-shell/*/chrome-headless-shell-*/chrome-headless-shell"))
    if shells:
        return str(shells[-1])
    raise RuntimeError("Chrome/Chromium not found; install Google Chrome")


def check_url(url):
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Only http(s) URLs can be captured: %s" % url[:120])
    return url


def slug(url):
    parsed = urlparse(url)
    text = (parsed.netloc + parsed.path).strip("/")
    return re.sub(r"[^A-Za-z0-9]+", "-", text).strip("-")[:80] or "page"


def shoot(chrome, url, device, full_page, wait_ms, target):
    width, height, scale, mobile = DEVICES[device]
    tall = height * 5 if full_page else height
    with tempfile.TemporaryDirectory() as profile:
        cmd = [chrome, "--headless=new", "--hide-scrollbars", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
               "--user-data-dir=%s" % profile, "--window-size=%d,%d" % (width, tall), "--force-device-scale-factor=%d" % scale,
               "--virtual-time-budget=%d" % wait_ms, "--screenshot=%s" % target]
        if mobile:
            cmd.append("--user-agent=%s" % MOBILE_UA)
        done = subprocess.run(cmd + [url], capture_output=True, text=True, timeout=120)
    if done.returncode != 0 or not Path(target).is_file():
        raise RuntimeError("Chrome could not capture %s: %s" % (url, (done.stderr or "").strip()[-300:]))


def analyse(path, full_page):
    """Trim the empty tail of full-page captures; flag blank/near-uniform pages (login walls, errors, not yet rendered)."""
    from PIL import Image, ImageStat
    img = Image.open(path).convert("RGB")
    if full_page:
        gray = img.convert("L")
        bottom = img.height
        step = max(8, img.height // 400)
        while bottom > img.height // 5:
            band = gray.crop((0, bottom - step, img.width, bottom))
            if ImageStat.Stat(band).stddev[0] > 2.5:
                break
            bottom -= step
        if bottom < img.height:
            img = img.crop((0, 0, img.width, min(img.height, bottom + step * 4)))
            img.save(path)
    spread = sum(ImageStat.Stat(img.resize((64, 64))).stddev) / 3
    return {"width": img.width, "height": img.height, "blank": spread < 6, "kb": round(Path(path).stat().st_size / 1024)}


def capture_one(chrome, url, device, params, out_dir):
    name = "%s-%s" % (slug(url), device)
    target = out_dir / (name + ".png")
    shoot(chrome, url, device, bool(params.get("fullPage")), int(params.get("waitMs") or 6000), str(target))
    info = analyse(target, bool(params.get("fullPage")))
    item = {"url": url, "device": device, "file": str(target), **info}
    frame = params.get("frame", "auto")
    if frame == "auto":
        frame = "phone" if device == "mobile" else "browser"
    if frame in ("browser", "phone"):
        framed = out_dir / (name + "-%s.png" % frame)
        if frame == "phone":
            phone_frame(target, framed)
        else:
            browser_frame(target, framed, urlparse(url).netloc)
        item["mockup"] = str(framed)
    return item


def main():
    params = json.loads(os.environ.get("VIPER_SKILL_PARAMS", "{}"))
    root = Path(os.environ.get("VIPER_PRO_WORKSPACE_ROOT") or os.getcwd()).resolve()
    urls = params.get("urls") or ([params["url"]] if params.get("url") else [])
    if not urls:
        raise ValueError("Give url or urls")
    if len(urls) > MAX_URLS:
        raise ValueError("At most %d URLs per call" % MAX_URLS)
    urls = [check_url(u.strip()) for u in urls]
    device = params.get("device", "both")
    devices = ["desktop", "mobile"] if device == "both" else [device]
    if any(d not in DEVICES for d in devices):
        raise ValueError("device must be desktop, mobile or both")
    out_dir = workspace_path(root, params.get("outputDir") or "input/screenshots")
    out_dir.mkdir(parents=True, exist_ok=True)
    chrome = chrome_binary()
    items, errors = [], []
    for url in urls:
        for dev in devices:
            try:
                items.append(capture_one(chrome, url, dev, params, out_dir))
            except Exception as error:  # noqa: BLE001 - one bad page must not lose the others
                errors.append({"url": url, "device": dev, "error": str(error)[:200]})
    for item in items:
        for key in ("file", "mockup"):
            if key in item:
                item[key] = str(Path(item[key]).relative_to(root))
    usable = [i for i in items if not i["blank"]]
    return {"status": "success" if items else "error", "screenshots": items, "usable": len(usable),
            "blank": [i["file"] for i in items if i["blank"]], "errors": errors}


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=True))
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)[:400]}))
        sys.exit(1)
