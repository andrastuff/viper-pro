"""Reads one attachment inside the sandbox and prints a window of its text. Core sends this file as main.py, so it needs no image rebuild.

options.json: {"name": "lampiran-x.pdf", "offset": 0, "sheet": null}. The runner keeps the last 6000 characters of the log, so
the window stays below that.
"""
import json
import logging
import sys
import warnings
from itertools import islice
from pathlib import Path

WINDOW, LINE = 5000, 1000


def cell(value):
    return "" if value is None else str(value).replace("\t", " ").replace("\r", " ").replace("\n", " / ")


def row(values):
    return "\t".join(cell(value) for value in values).rstrip("\t")


def workbook(path, wanted):
    from openpyxl import load_workbook
    book = load_workbook(path, read_only=True, data_only=True)
    sheets = book.worksheets
    names = [sheet.title for sheet in sheets]
    if wanted and wanted not in names:
        raise ValueError(f"no sheet named {wanted}; available: {', '.join(names)[:800]}")
    chosen = sheets[names.index(wanted)] if wanted else sheets[0]
    listed = "; ".join(f"{sheet.title} ({sheet.max_row or '?'} rows x {sheet.max_column or '?'} columns)" for sheet in sheets[:15])
    more = f"; and {len(sheets) - 15} more" if len(sheets) > 15 else ""
    rows = ((number, row(values)) for number, values in enumerate(chosen.iter_rows(values_only=True), 1))
    lines = (f"{number}: {text}" for number, text in rows if text)
    return f"Sheets: {listed[:700]}{more}\nShowing sheet: {chosen.title} (row number: tab-separated cells; empty rows left out)", lines


def pdf(path, _):
    from pypdf import PdfReader
    reader = PdfReader(path)
    if reader.is_encrypted and not reader.decrypt(""):
        raise ValueError("the PDF is locked with a password")

    def lines():
        for number, page in enumerate(reader.pages, 1):
            text = (page.extract_text() or "").strip()
            yield f"--- page {number} ---"
            yield from text.splitlines() if text else ["(no text on this page; view it with pages)"]
    return f"Pages: {len(reader.pages)}", lines()


def document(path, _):
    from docx import Document
    from docx.table import Table

    def lines():
        for item in Document(path).iter_inner_content():
            if isinstance(item, Table):
                yield from (row(part.text for part in entry.cells) for entry in item.rows)
            elif item.text.strip():
                yield from item.text.splitlines()
    return "Word document", lines()


def slides(path, _):
    from pptx import Presentation
    deck = Presentation(path)

    def lines():
        for number, slide in enumerate(deck.slides, 1):
            yield f"--- slide {number} ---"
            for shape in slide.shapes:
                if shape.has_text_frame and shape.text_frame.text.strip():
                    yield from shape.text_frame.text.splitlines()
                if shape.has_table:
                    yield from (row(part.text for part in entry.cells) for entry in shape.table.rows)
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
                yield "Notes: " + slide.notes_slide.notes_text_frame.text
    return f"Slides: {len(deck.slides)}", lines()


def plain(path, _):
    raw = path.read_bytes()
    if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
        text = raw.decode("utf-16", "replace")
    else:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("cp1252", "replace")
    lines = text.splitlines()
    return f"Lines: {len(lines)}", lines


def pieces(lines):
    """Long lines are split, not cut, so nothing is lost silently."""
    for line in lines:
        yield from (line[i:i + LINE] for i in range(0, len(line), LINE)) if line else [""]


def main():
    options = json.loads(Path("options.json").read_text(encoding="utf-8"))
    path, offset = Path("in") / options["name"], options["offset"]
    reader = {".xlsx": workbook, ".pdf": pdf, ".docx": document, ".pptx": slides}.get(path.suffix, plain)
    header, lines = reader(path, options.get("sheet"))
    shown, size, more = [], 0, False
    for line in islice(pieces(lines), offset, None):
        if size + len(line) + 1 > WINDOW:
            more = True
            break
        shown.append(line)
        size += len(line) + 1
    end = f"[more: call again with offset {offset + len(shown)}]" if more else "[end of file]"
    sys.stdout.buffer.write("\n".join([header, *shown, end]).encode("utf-8", "replace"))


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    logging.disable(logging.CRITICAL)
    try:
        main()
    except Exception as error:
        print(f"{type(error).__name__}: {str(error)[:900]}")
        sys.exit(1)
