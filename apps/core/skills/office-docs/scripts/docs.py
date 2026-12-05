"""office-docs entry: one content model -> PDF (HTML/CSS via Edge/Chrome), DOCX, PPTX, XLSX, CSV, HTML. Verifies every artifact."""
import json
import os
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from docmodel import SKILL_DIR, inside, load_doc, load_theme, plain, workspace_root  # noqa: E402

FORMATS = ("pdf", "docx", "pptx", "xlsx", "csv", "html")


def slug(text: str) -> str:
    value = re.sub(r"[^a-z0-9]+", "-", plain(text).lower()).strip("-")
    return value[:60] or "document"


def verify(fmt: str, path: Path) -> dict:
    """Re-open each artifact; failure here means the file is not trustworthy."""
    info = {"bytes": path.stat().st_size}
    if fmt == "pdf":
        head = path.read_bytes()[:5]
        if head != b"%PDF-":
            raise RuntimeError("PDF header missing")
        try:
            from pypdf import PdfReader
            reader = PdfReader(str(path))
            info["pages"] = len(reader.pages)
            info["textChars"] = sum(len(page.extract_text() or "") for page in reader.pages)
        except ImportError:
            info["pages"] = path.read_bytes().count(b"/Type /Page") - path.read_bytes().count(b"/Type /Pages")
    elif fmt == "docx":
        from docx import Document
        info["paragraphs"] = len(Document(str(path)).paragraphs)
    elif fmt == "pptx":
        from pptx import Presentation
        info["slides"] = len(Presentation(str(path)).slides)
    elif fmt == "xlsx":
        from openpyxl import load_workbook
        workbook = load_workbook(str(path), read_only=True)
        info["sheets"] = workbook.sheetnames
        workbook.close()
    elif fmt in ("csv", "html"):
        info["lines"] = path.read_text(encoding="utf-8-sig").count("\n")
    return info


def render(fmt: str, doc: dict, theme: dict, root: Path, out: Path) -> dict:
    if fmt in ("pdf", "html"):
        from render_html import build_html, print_pdf
        html_text = build_html(doc, theme, root)
        if fmt == "pdf" and not doc.get("keepHtml"):
            with tempfile.NamedTemporaryFile(suffix=".html", dir=out.parent, delete=False) as handle:
                html_path = Path(handle.name)
        else:
            html_path = out if fmt == "html" else out.with_suffix(".html")
        html_path.write_text(html_text, encoding="utf-8")
        if fmt == "pdf":
            try:
                print_pdf(html_path, out, doc.get("browser"))
            finally:
                if not doc.get("keepHtml"):
                    html_path.unlink(missing_ok=True)
        return {}
    import render_office
    return getattr(render_office, f"render_{fmt}")(doc, theme, root, out)


def main() -> dict:
    params = json.loads(os.environ.get("VIPER_SKILL_PARAMS", "{}"))
    if params.get("operation") == "list":
        return {"status": "success", "formats": list(FORMATS),
                "templates": sorted(p.stem for p in (SKILL_DIR / "templates").glob("*.html")),
                "themes": sorted(p.stem for p in (SKILL_DIR / "themes").glob("*.json"))}
    root = workspace_root()
    doc = load_doc(params, root)
    theme = load_theme(doc.get("theme"), root)
    formats = doc.get("formats") or ["pdf"]
    unknown = [f for f in formats if f not in FORMATS]
    if unknown:
        raise ValueError(f"Unsupported format(s): {unknown}; allowed: {list(FORMATS)}")
    out_dir = inside(root, doc.get("outputDir", "output/docs"))
    out_dir.mkdir(parents=True, exist_ok=True)
    base = doc.get("fileName") or slug(doc["title"])
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,80}", base):
        raise ValueError("fileName may contain letters, digits, dot, dash and underscore only")
    artifacts, errors = [], []
    for fmt in dict.fromkeys(formats):
        out = out_dir / f"{base}.{fmt}"
        try:
            extra = render(fmt, doc, theme, root, out)
            artifacts.append({"format": fmt, "path": out.relative_to(root).as_posix(), **extra, **verify(fmt, out)})
        except Exception as error:  # keep other formats going, report precisely
            errors.append({"format": fmt, "error": str(error)[:300]})
    status = "success" if artifacts and not errors else ("partial" if artifacts else "error")
    return {"status": status, "theme": theme.get("name"), "template": doc.get("template", "memo"),
            "artifacts": artifacts, "errors": errors}


if __name__ == "__main__":
    try:
        result = main()
        print(json.dumps(result, ensure_ascii=True))
        sys.exit(0 if result["status"] != "error" else 1)
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)[:400]}))
        sys.exit(1)
