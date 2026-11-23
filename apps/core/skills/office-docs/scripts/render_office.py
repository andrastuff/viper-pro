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
            runs(document.add_paragraph(style="Intense Quote" if kind == "callout" else None), block.get("text", ""))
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
            rows = block["rows"]
            table = document.add_table(rows=len(rows), cols=max(len(r) for r in rows))
            table.style = "Light Grid Accent 1"
            for r, row in enumerate(rows):
                for c, cell in enumerate(row):
                    target = table.cell(r, c).paragraphs[0]
                    runs(target, f"**{plain(cell)}**" if r == 0 else cell)
        elif kind == "image":
            from docx.shared import Cm
            document.add_picture(str(resolve_asset(block["path"], root)), width=Cm(15))
            if block.get("caption"):
                runs(document.add_paragraph(style="Caption"), block["caption"])
        elif kind == "pagebreak":
            document.add_page_break()
    document.core_properties.title = plain(doc["title"])
    document.save(str(out))
    return {"blocks": len(doc["blocks"])}


# ---------------- PPTX ----------------
def render_pptx(doc: dict, theme: dict, root: Path, out: Path) -> dict:
    """One slide per heading (level 2); blocks after it become the slide body. Tables get their own native table."""
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.util import Inches, Pt
    template = theme["office"].get("pptxTemplate")
    deck = Presentation(str(resolve_asset(template, root))) if template else Presentation()
    if not template:
        deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)
    primary, accent = RGBColor(*rgb(theme["colors"]["primary"])), RGBColor(*rgb(theme["colors"]["accent"]))
    font = theme["fonts"]["office"]

    def style_title(shape):
        for paragraph in shape.text_frame.paragraphs:
            for run in paragraph.runs:
                run.font.color.rgb, run.font.name, run.font.bold = primary, font, True

    title_slide = deck.slides.add_slide(deck.slide_layouts[0])
    title_slide.shapes.title.text = plain(doc["title"])
    style_title(title_slide.shapes.title)
    if len(title_slide.placeholders) > 1:
        title_slide.placeholders[1].text = plain(" | ".join(x for x in (doc.get("subtitle"), doc.get("meta")) if x))

    sections, current = [], None
    for block in doc["blocks"]:
        if block["type"] == "heading" and int(block.get("level", 2)) <= 2:
            current = {"title": block.get("text", ""), "blocks": []}
            sections.append(current)
        elif block["type"] != "pagebreak":
            if current is None:
                current = {"title": doc["title"], "blocks": []}
                sections.append(current)
            current["blocks"].append(block)

    width, height = deck.slide_width, deck.slide_height
    for section in sections:
        text_blocks = [b for b in section["blocks"] if b["type"] not in ("table", "image")]
        visual_blocks = [b for b in section["blocks"] if b["type"] in ("table", "image")]
        slide = deck.slides.add_slide(deck.slide_layouts[5])
        slide.shapes.title.text = plain(section["title"])
        style_title(slide.shapes.title)
        top = Inches(1.5)
        if text_blocks:
            box = slide.shapes.add_textbox(Inches(0.6), top, width - Inches(1.2), Inches(2.6 if visual_blocks else 5.3))
            frame = box.text_frame
            frame.word_wrap = True
            first = True
            for block in text_blocks:
                lines = block.get("items", []) if block["type"] in ("bullets", "numbered", "sources") else (
                    [f"{plain(i.get('value'))}  {plain(i.get('label'))}" for i in block.get("items", [])] if block["type"] == "kpis"
                    else [block.get("text", "")])
                for line in lines:
                    paragraph = frame.paragraphs[0] if first else frame.add_paragraph()
                    first = False
                    paragraph.text = ("\u2022 " if block["type"] in ("bullets", "numbered", "kpis", "sources") else "") + plain(line)
                    for run in paragraph.runs:
                        run.font.size, run.font.name = Pt(16 if len(lines) < 6 else 13), font
            top = Inches(4.3) if visual_blocks else top
        for block in visual_blocks[:1]:
            if block["type"] == "table":
                rows = block["rows"][:12]
                cols = max(len(r) for r in rows)
                shape = slide.shapes.add_table(len(rows), cols, Inches(0.6), top, width - Inches(1.2), Inches(0.4) * len(rows))
                for r, row in enumerate(rows):
                    for c in range(cols):
                        cell = shape.table.cell(r, c)
                        cell.text = plain(row[c]) if c < len(row) else ""
                        for paragraph in cell.text_frame.paragraphs:
                            for run in paragraph.runs:
                                run.font.size, run.font.name = Pt(11), font
                                if r == 0:
                                    run.font.bold = True
                        if r == 0:
                            cell.fill.solid()
                            cell.fill.fore_color.rgb = primary
            else:
                slide.shapes.add_picture(str(resolve_asset(block["path"], root)), Inches(0.6), top, height=height - top - Inches(0.5))
        bar = slide.shapes.add_shape(1, 0, height - Inches(0.12), width, Inches(0.12))
        bar.fill.solid()
        bar.fill.fore_color.rgb = accent
        bar.line.fill.background()
    deck.save(str(out))
    return {"slides": len(deck.slides)}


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
