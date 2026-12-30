"""DOCX / PPTX / XLSX / CSV renderers from the same block model. Optional master templates come from the theme."""
import csv
import re
from pathlib import Path

from docmodel import plain, resolve_asset, segments


def rgb(hex_color: str):
    value = hex_color.lstrip("#")
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


# ---------------- DOCX ----------------
def render_docx(doc: dict, theme: dict, root: Path, out: Path) -> dict:
    from docx import Document
    from docx.shared import Pt, RGBColor
    template = theme["office"].get("docxTemplate")
    document = Document(str(resolve_asset(template, root))) if template else Document()
    primary = RGBColor(*rgb(theme["colors"]["primary"]))
    style = document.styles["Normal"]
    style.font.name = theme["fonts"]["office"]
    style.font.size = Pt(10.5)

    def runs(paragraph, text):
        for value, bold, italic, url in segments(text):
            run = paragraph.add_run(value + (f" ({url})" if url else ""))
            run.bold, run.italic = bold or None, italic or None

    def heading(text, level):
        paragraph = document.add_heading(level=level)
        runs(paragraph, text)
        for run in paragraph.runs:
            run.font.color.rgb = primary

    heading(doc["title"], 0)
    if doc.get("subtitle"):
        runs(document.add_paragraph(), doc["subtitle"])
    if doc.get("meta"):
        runs(document.add_paragraph(), doc["meta"])
    if doc.get("disclaimer"):
        runs(document.add_paragraph(style="Intense Quote"), doc["disclaimer"])
    for block in doc["blocks"]:
        kind = block["type"]
        if kind == "heading":
            heading(block.get("text", ""), min(max(int(block.get("level", 2)) - 1, 1), 3))
        elif kind in ("paragraph", "callout"):
            label = f"{block['label']} " if kind == "callout" and block.get("label") else ""
            runs(document.add_paragraph(style="Intense Quote" if kind == "callout" else None), label + block.get("text", ""))
        elif kind == "quote":
            runs(document.add_paragraph(style="Quote"), block.get("text", ""))
        elif kind in ("bullets", "numbered", "sources"):
            list_style = "List Bullet" if kind == "bullets" else "List Number"
            for item in block.get("items", []):
                runs(document.add_paragraph(style=list_style), item)
        elif kind == "kpis":
            for item in block.get("items", []):
                runs(document.add_paragraph(style="List Bullet"), f"**{plain(item.get('value'))}** {plain(item.get('label'))}")
        elif kind == "table":
            from docx.oxml import OxmlElement
            from docx.oxml.ns import qn
            rows = block["rows"]
            table = document.add_table(rows=len(rows), cols=max(len(r) for r in rows))
            table.style = "Light Grid Accent 1"
            header = OxmlElement("w:tblHeader")
            header.set(qn("w:val"), "true")
            table.rows[0]._tr.get_or_add_trPr().append(header)
            for r, row in enumerate(rows):
                for c, cell in enumerate(row):
                    target = table.cell(r, c).paragraphs[0]
                    runs(target, f"**{plain(cell)}**" if r == 0 else cell)
            if block.get("caption"):
                runs(document.add_paragraph(style="Caption"), block["caption"])
        elif kind == "image":
            from PIL import Image
            section = document.sections[-1]
            available_width = section.page_width - section.left_margin - section.right_margin
            available_height = section.page_height - section.top_margin - section.bottom_margin - Pt(36)
            image_path = resolve_asset(block["path"], root)
            with Image.open(image_path) as image:
                width, height = image.size
            scale = min(available_width / width, available_height / height)
            document.add_picture(str(image_path), width=int(width * scale), height=int(height * scale))
            if block.get("caption"):
                runs(document.add_paragraph(style="Caption"), block["caption"])
        elif kind == "pagebreak":
            document.add_page_break()
    document.core_properties.title = plain(doc["title"])
    document.save(str(out))
    return {"blocks": len(doc["blocks"])}


# ---------------- PPTX ----------------
from render_slides import render_pptx


# ---------------- XLSX / CSV ----------------
def tables_of(doc: dict):
    found = [b for b in doc["blocks"] if b["type"] == "table"]
    if not found:
        raise ValueError("xlsx/csv output needs at least one table block")
    return found


THOUSANDS = re.compile(r"^-?\d{1,3}(\.\d{3})+$")   # Indonesian 30.060 -> 30060
INTEGER = re.compile(r"^-?(0|[1-9]\d*)$")
DECIMAL = re.compile(r"^-?(0|[1-9]\d*)[.,]\d+$")


def number(value):
    """Convert only unambiguous numbers; everything else ("81+", "Rp 5 juta", IDs with leading 0) stays text."""
    text = plain(value).strip()
    if THOUSANDS.match(text):
        return int(text.replace(".", ""))
    if INTEGER.match(text):
        return int(text)
    if DECIMAL.match(text):
        return float(text.replace(",", "."))
    return text


def typed(value):
    """Cells of a `typed` table keep their JSON type: text is never parsed, and long integers stay readable (Excel keeps 15 digits)."""
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int) and abs(value) >= 10 ** 15:
        return str(value)
    if isinstance(value, (int, float)):
        return value
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(value))


def append_typed(sheet, row):
    sheet.append([typed(cell) for cell in row])
    for cell in sheet[sheet.max_row]:
        if isinstance(cell.value, str):
            cell.data_type = "s"  # "=..." from a database is text, not a formula


def render_xlsx(doc: dict, theme: dict, root: Path, out: Path) -> dict:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    workbook = Workbook()
    workbook.remove(workbook.active)
    head_fill = PatternFill("solid", fgColor=theme["colors"]["primary"].lstrip("#"))
    for index, table in enumerate(tables_of(doc)):
        name = plain(table.get("sheet") or table.get("caption") or f"Sheet{index + 1}")[:31]
        for bad in '[]:*?/\\':
            name = name.replace(bad, " ")
        sheet = workbook.create_sheet(name.strip() or f"Sheet{index + 1}")
        for r, row in enumerate(table["rows"]):
            if table.get("typed"):
                append_typed(sheet, row)
            else:
                sheet.append([plain(cell) if r == 0 else number(cell) for cell in row])
        for cell in sheet[1]:
            cell.font, cell.fill = Font(bold=True, color="FFFFFF"), head_fill
        for c, column in enumerate(sheet.columns, start=1):
            longest = max(len(str(cell.value or "")) for cell in column)
            sheet.column_dimensions[get_column_letter(c)].width = min(max(10, longest + 2), 60)
            for cell in column:
                cell.alignment = Alignment(wrap_text=True, vertical="top")
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions
    workbook.save(str(out))
    return {"sheets": len(workbook.sheetnames)}


def render_csv(doc: dict, theme: dict, root: Path, out: Path) -> dict:
    table = tables_of(doc)[0]
    with open(out, "w", newline="", encoding="utf-8-sig") as handle:
        csv.writer(handle).writerows([[plain(cell) for cell in row] for row in table["rows"]])
    return {"rows": len(table["rows"])}
