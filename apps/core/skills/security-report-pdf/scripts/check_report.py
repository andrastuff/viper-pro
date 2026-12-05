#!/usr/bin/env python3
"""Verify layout, text clipping, overlaps, empty pages, and TOC integrity of a built security report PDF.

Usage:
  python check_report.py --pdf output/Laporan.pdf [--data report.json] [--margin PT] [--tolerance PT]
Returns JSON to stdout and exits 0 on pass, 1 on layout/structure errors.
"""
import argparse, html, json, re, sys

# Keep in sync with build_report.MARGIN (2 cm in points); header bar / footer line live inside these margins.
PAGE_MARGIN_PT = 56.693
HEADER_BAND_PT = 34.0   # header bar: 1.2 cm from the top
FOOTER_BAND_PT = 42.5   # footer line: baseline 1.1 cm from the bottom
TOLERANCE_PT = 2.0


def _norm(text):
    text = re.sub(r"<[^>]+>", "", html.unescape(text or ""))
    return re.sub(r"\s+", " ", text).strip().casefold()


def _spans(page, fitz):
    """Every non-empty text span, including text outside the page (MuPDF clips to the mediabox by default)."""
    flags = fitz.TEXTFLAGS_DICT & ~fitz.TEXT_MEDIABOX_CLIP
    everywhere = fitz.Rect(-1e5, -1e5, 1e5, 1e5)  # clip=None would still clip to the cropbox
    out = []
    for b, block in enumerate(page.get_text("dict", clip=everywhere, flags=flags).get("blocks", [])):
        if block.get("type") != 0:
            continue
        for ln, line in enumerate(block.get("lines", [])):
            for span in line.get("spans", []):
                text = span.get("text", "").strip()
                if text:
                    out.append(((b, ln), fitz.Rect(span["bbox"]), text))
    return out


def _check_bounds(idx, rect, spans, margin, tol, errors):
    for _, box, text in spans:
        snippet = text[:40]
        if box.x1 <= 0 or box.y1 <= 0 or box.x0 >= rect.width or box.y0 >= rect.height:
            errors.append(f"off_page: p.{idx + 1} text outside the page at ({box.x0:.1f},{box.y0:.1f}) '{snippet}'")
            continue
        if box.x0 < margin - tol or box.x1 > rect.width - margin + tol:
            errors.append(f"horizontal_overflow: p.{idx + 1} span x=[{box.x0:.1f},{box.x1:.1f}] outside margins "
                          f"[{margin:.1f},{rect.width - margin:.1f}] '{snippet}'")
        in_header = box.y1 <= HEADER_BAND_PT + tol
        in_footer = box.y0 >= rect.height - FOOTER_BAND_PT - tol
        if not (in_header or in_footer) and (box.y0 < margin - tol or box.y1 > rect.height - margin + tol):
            errors.append(f"vertical_overflow: p.{idx + 1} span y=[{box.y0:.1f},{box.y1:.1f}] inside the "
                          f"{margin:.1f} pt margin '{snippet}'")


def _check_overlaps(idx, spans, errors, limit=5):
    """Spans of different lines whose boxes cross clearly (not just touching ascenders/descenders)."""
    found = 0
    ordered = sorted(spans, key=lambda s: s[1].y0)
    for i, (line_a, a, text_a) in enumerate(ordered):
        for line_b, b, text_b in ordered[i + 1:]:
            if b.y0 >= a.y1:
                break
            if line_a == line_b:
                continue
            iw = min(a.x1, b.x1) - max(a.x0, b.x0)
            ih = min(a.y1, b.y1) - max(a.y0, b.y0)
            if iw > 1.5 and ih > 0.35 * min(a.height, b.height):
                errors.append(f"text_overlap: p.{idx + 1} '{text_a[:30]}' overlaps '{text_b[:30]}'")
                found += 1
                if found >= limit:
                    return


def _toc_pages(doc, toc):
    """Printed TOC pages: after the cover, before the first chapter page."""
    first = min((entry[2] for entry in toc if entry[2] > 0), default=0)
    return range(1, max(1, first - 1))


def _toc_rows(doc, toc, fitz):
    """Printed TOC as visual rows (spans on one baseline, left to right): 'title . . . page'."""
    rows = []
    for i in _toc_pages(doc, toc):
        current, last_y = [], None
        for _, box, text in sorted(_spans(doc[i], fitz), key=lambda s: (round((s[1].y0 + s[1].y1) / 2), s[1].x0)):
            mid = (box.y0 + box.y1) / 2
            if last_y is not None and abs(mid - last_y) > 3:
                rows.append(current); current = []
            current.append((box.x0, text)); last_y = mid
        if current:
            rows.append(current)
    return [_norm(" ".join(t for _, t in sorted(r))) for r in rows]


def _check_toc(doc, toc, data_path, fitz, errors):
    with open(data_path, encoding="utf-8-sig") as f:
        data = json.load(f)
    bookmarks = [(_norm(entry[1]), entry[2]) for entry in toc if _norm(entry[1])]
    rows = _toc_rows(doc, toc, fitz)
    # A long title may wrap: also try each row joined with the next one.
    printed = rows + [a + " " + b for a, b in zip(rows, rows[1:])]
    checked = []
    for sec in data.get("sections", []):
        title = _norm(sec.get("title", ""))
        if not title:
            continue
        checked.append(title)
        pages = [p for t, p in bookmarks if t == title]
        if not pages:
            errors.append(f"toc_mismatch: section '{title}' missing from PDF bookmarks")
            continue
        if printed:
            rx = re.compile(re.escape(title) + r"[\s.·]*(\d+)$")
            m = next((m for m in map(rx.match, printed) if m), None)
            if not m:
                errors.append(f"toc_mismatch: section '{title}' missing from the printed Daftar Isi")
            elif int(m.group(1)) != pages[0]:
                errors.append(f"toc_page_mismatch: section '{title}' printed on p.{m.group(1)}, bookmark p.{pages[0]}")
    return checked


def check_pdf(pdf_path, data_path=None, margin=PAGE_MARGIN_PT, tol=TOLERANCE_PT):
    try:
        import pymupdf as fitz
    except ImportError:
        import fitz

    doc = fitz.open(pdf_path)
    errors, warnings = [], []

    if doc.page_count < 3:
        errors.append(f"too_few_pages: expected >= 3 (cover, TOC, body), got {doc.page_count}")

    all_text_pages = []
    for idx in range(doc.page_count):
        page = doc[idx]
        text = page.get_text("text").strip()
        all_text_pages.append(text)
        spans = _spans(page, fitz)
        if not text:
            errors.append(f"empty_page: page {idx + 1} has no extractable text")
        _check_bounds(idx, page.rect, spans, margin, tol, errors)
        _check_overlaps(idx, spans, errors)

    toc = doc.get_toc()
    if not toc:
        errors.append("missing_toc_bookmarks: PDF has no outline entries")

    joined = "\n".join(all_text_pages)
    if not re.search(r"Daftar Isi|Table of Contents", all_text_pages[1] if len(all_text_pages) > 1 else joined, re.I):
        errors.append("missing_toc_page: Daftar Isi heading not found")
    if not re.search(r"Keterbatasan|Limitations", joined, re.I):
        errors.append("missing_limits_chapter: 'Keterbatasan' / 'Limitations' chapter missing")

    chapters_checked = _check_toc(doc, toc, data_path, fitz, errors) if data_path else []

    return {
        "ok": len(errors) == 0,
        "pages": doc.page_count,
        "tocEntries": len(toc),
        "errors": errors,
        "warnings": warnings,
        "chaptersChecked": chapters_checked,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pdf", required=True)
    ap.add_argument("--data")
    ap.add_argument("--margin", type=float, default=PAGE_MARGIN_PT, help="page margin in pt (build_report.MARGIN)")
    ap.add_argument("--tolerance", type=float, default=TOLERANCE_PT, help="allowed intrusion into the margin, pt")
    a = ap.parse_args()
    res = check_pdf(a.pdf, a.data, a.margin, a.tolerance)
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
