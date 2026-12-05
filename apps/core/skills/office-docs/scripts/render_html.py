"""HTML rendering (template + theme CSS variables) and PDF printing through an installed Chromium browser (Edge/Chrome)."""
import base64
import html
import mimetypes
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from docmodel import SKILL_DIR, inside, plain, resolve_asset, to_html

BROWSER_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/microsoft-edge",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    os.path.expanduser("~/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
    os.path.expanduser("~/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
    "/snap/bin/chromium", "/usr/bin/brave-browser",
]
CALLOUT_LABELS = {"info": "", "warn": "Perhatian:", "bad": "Risiko:", "good": "Catatan:"}


def data_uri(path: Path) -> str:
    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    if not mime.startswith("image/"):
        raise ValueError(f"Not an image: {path.name}")
    if path.stat().st_size > 5_000_000:
        raise ValueError(f"Image too large (>5 MB): {path.name}")
    return f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"


def block_html(block: dict, root: Path) -> str:
    kind = block["type"]
    if kind == "heading":
        level = min(max(int(block.get("level", 2)), 2), 3)
        return f"<h{level}>{to_html(block.get('text'))}</h{level}>"
    if kind == "paragraph":
        return f"<p>{to_html(block.get('text'))}</p>"
    if kind in ("bullets", "numbered"):
        tag = "ol" if kind == "numbered" else "ul"
        return f"<{tag}>" + "".join(f"<li>{to_html(item)}</li>" for item in block.get("items", [])) + f"</{tag}>"
    if kind == "table":
        rows = block["rows"]
        head = "".join(f"<th>{to_html(cell)}</th>" for cell in rows[0])
        body = "".join("<tr>" + "".join(f"<td>{to_html(cell)}</td>" for cell in row) + "</tr>" for row in rows[1:])
        widths = block.get("widths")
        cols = "".join(f'<col style="width:{float(w)}%">' for w in widths) if widths else ""
        caption = f"<caption>{to_html(block['caption'])}</caption>" if block.get("caption") else ""
        return f"<table>{caption}<colgroup>{cols}</colgroup><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>"
    if kind == "callout":
        variant = block.get("variant", "info") if block.get("variant") in CALLOUT_LABELS else "info"
        label = block.get("label", CALLOUT_LABELS[variant])
        label_html = f'<span class="label">{html.escape(label)}</span>' if label else ""
        return f'<div class="callout {variant}">{label_html}{to_html(block.get("text"))}</div>'
    if kind == "quote":
        return f"<blockquote>{to_html(block.get('text'))}</blockquote>"
    if kind == "kpis":
        cards = "".join(f'<div class="kpi"><div class="value">{to_html(item.get("value"))}</div>'
                        f'<div class="label">{to_html(item.get("label"))}</div></div>' for item in block.get("items", []))
        return f'<div class="kpis">{cards}</div>'
    if kind == "image":
        src = data_uri(resolve_asset(block["path"], root))
        caption = f"<figcaption>{to_html(block['caption'])}</figcaption>" if block.get("caption") else ""
        return f'<figure><img src="{src}" alt="{html.escape(plain(block.get("caption", "")))}">{caption}</figure>'
    if kind == "sources":
        items = "".join(f"<li>{to_html(item)}</li>" for item in block.get("items", []))
        return f'<ol class="sources">{items}</ol>'
    if kind == "pagebreak":
        return '<div class="pagebreak"></div>'
    return ""


def css_text(value: str) -> str:
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ") + '"'


def theme_css(theme: dict, doc: dict) -> str:
    colors = theme["colors"]
    fonts = theme["fonts"]
    variables = "".join(f"--{key}:{value};" for key, value in colors.items())
    variables += f"--font-body:{fonts['body']};--font-heading:{fonts['heading']};--font-mono:{fonts['mono']};"
    footer = doc.get("footer") or theme["brand"].get("footer") or ""
    page_label = doc.get("pageLabel", "Halaman")
    page = theme["page"]
    margin_box = "font-family: sans-serif; font-size: 7.5pt; color: #6b7280;"
    page_rule = (f"@page {{ size: {page['size']}{' landscape' if doc.get('landscape') else ''}; margin: {page['margin']};"
                 f" @bottom-left {{ content: {css_text(footer)}; {margin_box} }}"
                 f" @bottom-right {{ content: {css_text(page_label + ' ')} counter(page) \" / \" counter(pages); {margin_box} }} }}")
    base = (SKILL_DIR / "templates" / "base.css").read_text(encoding="utf-8")
    return f":root{{{variables}}}\n{page_rule}\n{base}\n{theme.get('css', '')}\n{doc.get('css', '')}"


def build_html(doc: dict, theme: dict, root: Path) -> str:
    template_name = doc.get("template", "memo")
    if "/" in template_name or "\\" in template_name or template_name.endswith(".html"):
        template_path = inside(root, template_name)
    else:
        template_path = SKILL_DIR / "templates" / f"{template_name}.html"
    if not template_path.is_file():
        available = sorted(p.stem for p in (SKILL_DIR / "templates").glob("*.html"))
        raise ValueError(f"Template not found: {template_name}. Available: {', '.join(available)} or a workspace .html path")
    logo = theme["brand"].get("logo") or ""
    logo_html = f'<img class="logo" src="{data_uri(resolve_asset(logo, root))}" alt="logo">' if logo else ""
    disclaimer = doc.get("disclaimer")
    values = {
        "lang": html.escape(doc.get("lang", "id")), "title": to_html(doc["title"]), "subtitle": to_html(doc.get("subtitle", "")),
        "kicker": to_html(doc.get("kicker", "")), "meta": to_html(doc.get("meta", "")), "logo": logo_html,
        "disclaimer": f'<div class="callout warn">{to_html(disclaimer)}</div>' if disclaimer else "",
        "css": theme_css(theme, doc), "body": "\n".join(block_html(block, root) for block in doc["blocks"]),
    }
    text = template_path.read_text(encoding="utf-8")
    for key, value in values.items():
        text = text.replace("{{" + key + "}}", value)
    return text


def find_browser(explicit=None) -> str:
    for candidate in [explicit, os.environ.get("VIPER_BROWSER_EXECUTABLE")]:
        if candidate and Path(candidate).is_file():
            return candidate
    for cache_dir in [Path.home() / "Library/Caches/ms-playwright", Path.home() / ".cache/ms-playwright"]:
        if cache_dir.is_dir():
            for p in sorted(cache_dir.glob("chromium-*/chrome-mac*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"), reverse=True):
                if p.is_file():
                    return str(p)
            for p in sorted(cache_dir.glob("chromium-*/chrome-linux*/chrome"), reverse=True):
                if p.is_file():
                    return str(p)
    for candidate in [*BROWSER_CANDIDATES, "/Applications/Opera.app/Contents/MacOS/Opera",
                      *(shutil.which(name) for name in ("msedge", "chromium", "chromium-browser", "google-chrome", "chrome", "opera"))]:
        if candidate and Path(candidate).is_file():
            return candidate
    raise RuntimeError("No Chromium-based browser found for PDF printing. Install Edge/Chrome/Chromium or pass 'browser'.")


def print_pdf(html_path: Path, pdf_path: Path, browser=None, timeout=120) -> None:
    exe = find_browser(browser)
    if pdf_path.exists():
        pdf_path.unlink()
    with tempfile.TemporaryDirectory(prefix="office-docs-browser-") as profile:
        command = [exe, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
                   "--disable-extensions", "--no-pdf-header-footer", "--print-to-pdf-no-header",
                   f"--user-data-dir={profile}", f"--print-to-pdf={pdf_path.resolve()}", html_path.resolve().as_uri()]
        result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    if not pdf_path.is_file() or pdf_path.stat().st_size == 0:
        raise RuntimeError(f"Browser did not produce a PDF (exit {result.returncode}): {(result.stderr or '')[-300:]}")
