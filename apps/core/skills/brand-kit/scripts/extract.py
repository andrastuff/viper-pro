"""Brand kit from a website: name, description, logo (SVG rendered to PNG), palette, video colours and fonts -> brand.json."""
import colorsys
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.request
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from palette import choose_colors, logo_colors  # noqa: E402

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0 Safari/537.36"
GENERIC_FONTS = {"sans-serif", "serif", "monospace", "system-ui", "inherit", "initial", "ui-sans-serif", "ui-serif", "ui-monospace",
                 "-apple-system", "blinkmacsystemfont", "segoe ui", "roboto", "helvetica", "helvetica neue", "arial", "emoji",
                 "apple color emoji", "segoe ui emoji", "noto color emoji", "var"}


def workspace_path(root, value):
    base = Path(root).resolve()
    target = (base / value).resolve()
    if target != base and base not in target.parents:
        raise ValueError("Path must stay inside the workspace")
    return target


def fetch(url, limit=4_000_000):
    request = urllib.request.Request(url, headers={"user-agent": UA, "accept-language": "id,en;q=0.8"})
    with urllib.request.urlopen(request, timeout=25) as response:
        return response.read(limit), response.headers.get("content-type", ""), response.geturl()


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta, self.icons, self.images, self.styles, self.inline_css, self.title = {}, [], [], [], [], ""
        self._in_title = self._in_style = False

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "meta":
            key = (a.get("property") or a.get("name") or "").lower()
            if key:
                self.meta[key] = a.get("content", "")
        elif tag == "link":
            rel = a.get("rel", "").lower()
            if "icon" in rel:
                self.icons.append((rel, a.get("sizes", ""), a.get("href", "")))
            if "stylesheet" in rel or a.get("as") == "style":
                self.styles.append(a.get("href", ""))
        elif tag == "img":
            hint = " ".join([a.get("src", ""), a.get("alt", ""), a.get("class", ""), a.get("id", "")]).lower()
            if "logo" in hint:
                self.images.append(a.get("src", ""))
        elif tag == "title":
            self._in_title = True
        elif tag == "style":
            self._in_style = True

    def handle_endtag(self, tag):
        self._in_title = self._in_title and tag != "title"
        self._in_style = self._in_style and tag != "style"

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        if self._in_style:
            self.inline_css.append(data)


def site_name(page, host):
    name = page.meta.get("og:site_name") or page.meta.get("application-name")
    if not name:
        title = page.title.strip()
        name = re.split(r"\s+[|\-–—:]\s+", title)[0] if title else ""
    fallback = host.split(".")[-2] if "." in host else host
    return (name or fallback).strip()[:80]


def logo_candidates(page, base):
    """Best first: an <img> named logo, then large touch icons, other icons, og:image."""
    def icon_size(item):
        match = re.search(r"(\d+)", item[1] or "")
        return int(match.group(1)) if match else (180 if "apple" in item[0] else 32)
    icons = sorted(page.icons, key=icon_size, reverse=True)
    ordered = page.images + [href for rel, _, href in icons if "apple" in rel] + [href for _, _, href in icons]
    ordered += ["/logo.svg", "/logo.png", page.meta.get("og:image", "")]
    seen, out = set(), []
    for href in ordered:
        if href and not href.startswith("data:"):
            url = urljoin(base, href)
            if url not in seen:
                seen.add(url)
                out.append(url)
    return out


def svg_to_png(svg_bytes, target):
    """Render an SVG with headless Chrome on a transparent page, then trim the empty margin."""
    from PIL import Image
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "web-screenshot" / "scripts"))
    from capture import chrome_binary
    with tempfile.TemporaryDirectory() as tmp:
        page = Path(tmp) / "logo.html"
        svg = svg_bytes.decode("utf-8", "replace")
        page.write_text("<html><body style='margin:0;background:transparent'><div style='width:1200px;height:600px;display:flex;"
                        "align-items:center;justify-content:center'><div style='width:1000px;height:500px'>%s</div></div></body></html>"
                        % re.sub(r"<svg", "<svg style='width:100%;height:100%'", svg, count=1), encoding="utf-8")
        shot = Path(tmp) / "shot.png"
        subprocess.run([chrome_binary(), "--headless=new", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000",
                        "--user-data-dir=%s" % Path(tmp, "p"), "--window-size=1200,600", "--screenshot=%s" % shot, page.as_uri()],
                       capture_output=True, timeout=60)
        img = Image.open(shot).convert("RGBA")
        box = img.getbbox()
        (img.crop(box) if box else img).save(target)


def save_logo(candidates, out_dir):
    from PIL import Image
    for url in candidates[:8]:
        try:
            data, ctype, _ = fetch(url, 3_000_000)
        except Exception:  # noqa: BLE001 - try the next candidate
            continue
        target = out_dir / "logo.png"
        try:
            if "svg" in ctype or url.lower().split("?")[0].endswith(".svg") or data[:200].lstrip().startswith(b"<svg"):
                svg_to_png(data, target)
            else:
                Path(out_dir / "logo-src").write_bytes(data)
                img = Image.open(out_dir / "logo-src").convert("RGBA")
                (out_dir / "logo-src").unlink()
                if img.width < 48:
                    continue  # a 16px favicon is not a usable logo
                img.save(target)
            return target, url
        except Exception:  # noqa: BLE001
            continue
    return None, None


def css_text(page, base):
    chunks = list(page.inline_css)
    for href in page.styles[:5]:
        try:
            data, _, _ = fetch(urljoin(base, href), 2_000_000)
            chunks.append(data.decode("utf-8", "replace"))
        except Exception:  # noqa: BLE001
            continue
    return "\n".join(chunks)


def css_colors(css, theme_color):
    counts = Counter()
    for match in re.findall(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b", css):
        full = "".join(c * 2 for c in match) if len(match) == 3 else match
        counts["#" + full.upper()] += 1
    for r, g, b in re.findall(r"rgba?\(\s*(\d{1,3})[ ,]+(\d{1,3})[ ,]+(\d{1,3})", css):
        counts["#%02X%02X%02X" % (min(255, int(r)), min(255, int(g)), min(255, int(b)))] += 1
    named = {}
    for name, value in re.findall(r"--([\w-]*(?:primary|brand|accent|secondary)[\w-]*)\s*:\s*(#[0-9a-fA-F]{6})", css):
        named.setdefault(name.lower(), value.upper())
    if re.fullmatch(r"#[0-9a-fA-F]{6}", theme_color or ""):
        counts[theme_color.upper()] += 50
    return counts, named


def css_fonts(css):
    fonts = Counter()
    for family in re.findall(r"font-family\s*:\s*([^;}{]+)", css):
        for name in family.split(","):
            clean = name.strip().strip("'\"").strip()
            if clean and clean.lower() not in GENERIC_FONTS and not clean.lower().startswith("var(") and len(clean) < 40:
                fonts[clean] += 1
    seen, out = set(), []
    for name, _ in fonts.most_common(12):
        key = re.sub(r"[^a-z]", "", name.lower())
        if "fallback" in key or key in seen or re.search(r"mono|menlo|consolas|courier", key):
            continue
        seen.add(key)
        out.append(name[0].upper() + name[1:])
    return out[:4]


def main():
    params = json.loads(os.environ.get("VIPER_SKILL_PARAMS", "{}"))
    root = Path(os.environ.get("VIPER_PRO_WORKSPACE_ROOT") or os.getcwd()).resolve()
    url = str(params.get("url", "")).strip()
    if not re.match(r"^https?://", url):
        url = "https://" + url if url else ""
    parsed = urlparse(url)
    if not parsed.netloc:
        raise ValueError("Give the website url")
    html, _, final = fetch(url)
    page = Page()
    page.feed(html.decode("utf-8", "replace"))
    host = urlparse(final).netloc.lower().removeprefix("www.")
    out_dir = workspace_path(root, params.get("outputDir") or "brand/%s" % host)
    out_dir.mkdir(parents=True, exist_ok=True)

    logo, logo_url = save_logo(logo_candidates(page, final), out_dir)
    css = css_text(page, final)
    counts, named = css_colors(css, page.meta.get("theme-color", ""))
    colors, palette, style = choose_colors(counts, named, logo_colors(logo) if logo else [], params.get("mode"))
    kit = {"name": site_name(page, host), "domain": host, "url": final,
           "description": (page.meta.get("og:description") or page.meta.get("description") or "")[:300],
           "logo": str(logo.relative_to(root)) if logo else None, "logoSource": logo_url, "colors": colors, "palette": palette,
           "fonts": css_fonts(css), "style": style}
    target = out_dir / "brand.json"
    target.write_text(json.dumps(kit, indent=2, ensure_ascii=False), encoding="utf-8")
    preview = out_dir / "preview.png"
    from palette import preview_card
    preview_card(kit, logo, preview)
    return {"status": "success", "brandKit": str(target.relative_to(root)), "preview": str(preview.relative_to(root)), **kit}


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=True))
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)[:400]}))
        sys.exit(1)
