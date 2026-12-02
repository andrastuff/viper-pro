#!/usr/bin/env python3
"""Verify layout, text clipping, empty pages, and TOC integrity of a built security report PDF.

Usage:
  python check_report.py --pdf output/Laporan.pdf [--data report.json]
Returns JSON to stdout and exits 0 on pass, 1 on layout/structure errors.
"""
import argparse, html, json, re, sys


def check_pdf(pdf_path, data_path=None):
    try:
        import pymupdf as fitz
    except ImportError:
        import fitz

    doc = fitz.open(pdf_path)
    errors, warnings = [], []
    margin = 18.0  # ~0.63 cm safe outer bound inside 2 cm margins

    if doc.page_count < 3:
        errors.append(f"too_few_pages: expected >= 3 (cover, TOC, body), got {doc.page_count}")

    all_text_pages = []
    for idx in range(doc.page_count):
        page = doc[idx]
        rect = page.rect
        text = page.get_text("text").strip()
        all_text_pages.append(text)
        if not text:
            errors.append(f"empty_page: page {idx + 1} has no extractable text")
            continue
        info = page.get_text("dict")
        for block in info.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    stext = span.get("text", "").strip()
                    if not stext:
                        continue
                    x0, y0, x1, y1 = span["bbox"]
                    if x1 > rect.width - margin or x0 < margin - 4:
                        errors.append(f"horizontal_overflow: p.{idx + 1} span x=[{x0:.1f},{x1:.1f}]/{rect.width:.1f} '{stext[:40]}'")
                    if y0 < 10 or y1 > rect.height - 10:
                        warnings.append(f"vertical_edge: p.{idx + 1} span y=[{y0:.1f},{y1:.1f}]/{rect.height:.1f} '{stext[:40]}'")

    toc = doc.get_toc()
    if not toc:
        errors.append("missing_toc_bookmarks: PDF has no outline entries")

    joined = "\n".join(all_text_pages)
    if not re.search(r"Daftar Isi|Table of Contents", all_text_pages[1] if len(all_text_pages) > 1 else joined, re.I):
        errors.append("missing_toc_page: Daftar Isi heading not found")
    if not re.search(r"Keterbatasan|Limitations", joined, re.I):
        errors.append("missing_limits_chapter: 'Keterbatasan' / 'Limitations' chapter missing")

    chapters_checked = []
    if data_path:
        with open(data_path, encoding="utf-8-sig") as f:
            data = json.load(f)
        toc_titles = [entry[1] for entry in toc]
        for sec in data.get("sections", []):
            raw_title = sec.get("title", "")
            title = re.sub(r"<[^>]+>", "", html.unescape(raw_title)).strip()
            chapters_checked.append(title)
            if title and not any(title in t or t in title for t in toc_titles):
                errors.append(f"toc_mismatch: section '{title}' missing from PDF bookmarks")

    result = {
        "ok": len(errors) == 0,
        "pages": doc.page_count,
        "tocEntries": len(toc),
        "errors": errors,
        "warnings": warnings,
        "chaptersChecked": chapters_checked,
    }
    return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pdf", required=True)
    ap.add_argument("--data")
    a = ap.parse_args()
    res = check_pdf(a.pdf, a.data)
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
